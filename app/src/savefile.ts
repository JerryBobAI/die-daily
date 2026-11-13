/**
 * 统一产物落盘，两段式：手势内 prepareArtifactTarget 敲定落点（授权/选目录），
 * blob 就绪后 saveArtifact 静默写入（只查 queryPermission，无需手势）。
 * 目录句柄存 IndexedDB 复用——首次选一次 die-daily 后续静默写入；环境不支持
 * （如 Safari）/用户取消/写失败回退浏览器默认下载（a.download）。
 * 命名模板：L{关卡}-CLEAR/OVER-YYYY-MM-DD_HHMMSS.{ext}
 */

const DB_NAME = 'diedaily-fs';
const STORE = 'kv';
const KEY = 'artifactDir';

type DirPicker = (opts?: {
  id?: string;
  startIn?: string;
  mode?: 'read' | 'readwrite';
}) => Promise<FileSystemDirectoryHandle>;

/** lib.dom 未收录的 File System Access 权限查询（Chrome 实现） */
interface PermHandle {
  queryPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
}

function idbReq<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

/** 打开库并确保 kv store 存在。浏览器里可能残留早期版本旧库（版本号相同则
 *  onupgradeneeded 不触发，store 缺失 → 事务抛 NotFoundError → 保存无声兜底，
 *  2026-11-08 实锤根因）：检测到缺 store 就升一版补建 */
async function openDb(): Promise<IDBDatabase> {
  const open = (v?: number) =>
    new Promise<IDBDatabase>((res, rej) => {
      const req = v === undefined ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, v);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  let db = await open();
  if (!db.objectStoreNames.contains(STORE)) {
    const v = db.version;
    db.close();
    db = await open(v + 1);
  }
  return db;
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  // objectStore 参数是 store 名——历史版本误传 KEY（='artifactDir'）致 NotFoundError，
  // 句柄从未真正落库，每次会话后保存都无声兜底（2026-11-08 实锤根因）
  return idbReq(db.transaction(STORE).objectStore(STORE).get(key)) as Promise<T | undefined>;
}

async function idbSet(key: string, val: unknown): Promise<void> {
  const db = await openDb();
  await idbReq(db.transaction(STORE, 'readwrite').objectStore(STORE).put(val, key));
}

/** 读目录句柄，坏句柄自愈：Chrome 升级后存 idb 的旧 handle 会反序列化失败（RecoveryError），
 *  永久坏状态会让每次保存都无声落兜底（2026-11-08 L1 mp4 落 Downloads 根疑似根因）——清掉重置 */
async function idbGetDir(): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    const d = await idbGet<FileSystemDirectoryHandle>(KEY);
    return d;
  } catch (e) {
    console.warn('[savefile] dir handle read failed, reset (picker on next save)', e);
    try { await idbSet(KEY, undefined); } catch {/* 清不掉就算了 */}
    return undefined;
  }
}

async function ensurePerm(h: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const p = h as unknown as PermHandle;
    if (await p.queryPermission({ mode: 'readwrite' }) === 'granted') return true;
    // requestPermission 需要用户手势：保存按钮点击链路里 transient activation 窗口内有效
    return await p.requestPermission({ mode: 'readwrite' }) === 'granted';
  } catch {
    return false;
  }
}

/** 选定目录句柄缓存：prepareArtifactTarget 敲定，saveArtifact 静默取用 */
let cachedDir: FileSystemDirectoryHandle | null = null;
/** prepare 单飞锁：同一时刻只跑一个授权/picker 流程（并发 requestPermission 会互拒） */
let preparing: Promise<void> | null = null;
/** 每次保存完成的路由回调（'share'=系统分享面板；'dir'=写入选定目录；'download'=兜底浏览器下载） */
let routeCb: ((r: 'share' | 'dir' | 'download', name: string) => void) | null = null;

/** 订阅保存路由结果（game.ts 用来在兜底发生时 UI 明示，避免无声落错目录） */
export function onArtifactRoute(cb: (r: 'share' | 'dir' | 'download', name: string) => void): void {
  routeCb = cb;
}

/** 目录落点状态（设置面板显示用）。file:// 下 API 即使存在也调用必败——直接标不支持 */
export function artifactDirState(): 'ok' | 'none' | 'unsupported' {
  if (location.protocol === 'file:' || !('showDirectoryPicker' in window)) return 'unsupported';
  return cachedDir ? 'ok' : 'none';
}

/**
 * 用户手势链路内调用（保存按钮/设置面板点击）：把目录落点敲定——权限问成 granted
 * （Chrome 重载页面会收回权限重新弹气泡），丢了就弹目录选择器重选。必须 await 完成
 * 后再保存：blob 常在点击后才就绪，补下载走异步回调，那时手势已失效。之后的
 * saveArtifact 只查 queryPermission（无需手势），权限已 granted 即静默写入。
 */
export function prepareArtifactTarget(): Promise<void> {
  if (preparing) return preparing;
  preparing = (async () => {
    const picker = (window as unknown as { showDirectoryPicker?: DirPicker }).showDirectoryPicker;
    console.info('[savefile] prepare start');
    try {
      let dir = cachedDir ?? (await idbGetDir());
      if (dir && (await ensurePerm(dir))) {
        console.info('[savefile] permission granted');
      } else {
        if (dir) console.warn('[savefile] permission denied (bubble dismissed/policy), reopening picker');
        dir = undefined;
      }
      if (!dir && picker) {
        try {
          dir = await picker({ id: 'die-daily', startIn: 'downloads', mode: 'readwrite' });
          await idbSet(KEY, dir);
          console.info('[savefile] new dir selected');
        } catch {
          dir = undefined; // 用户取消（Esc）：本次走兜底，不骚扰
          console.warn('[savefile] picker cancelled/failed');
        }
      }
      cachedDir = dir ?? null;
    } catch (e) {
      console.warn('[savefile] prepare error', e);
    }
    preparing = null;
  })();
  return preparing;
}

/** L5-CLEAR-2026-11-08_190812[.png]；ext 缺省=不带扩展名（录像/GIF 由保存器补） */
export function artifactName(level: number, kind: 'CLEAR' | 'OVER', ext?: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `L${level}-${kind}-${t}${ext ? `.${ext}` : ''}`;
}

async function toBlob(src: Blob | string): Promise<Blob> {
  if (typeof src !== 'string') return src;
  const r = await fetch(src);
  return r.blob();
}

async function anchorDownload(name: string, blob: Blob): Promise<void> {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/**
 * 触屏设备优先走系统分享面板：iOS「存储视频/图像」直达相册、Android 存相册/发微信。
 * a.download 在 iOS 只落「文件」App 不进相册（2026-11-11 真机反馈「保存没进相册」）。
 * 无手势上下文（录像 onstop 后补保存）/用户取消/类型不支持 → false 静默降级原路径。
 */
async function tryShare(name: string, blob: Blob): Promise<boolean> {
  if (navigator.maxTouchPoints < 1 || !navigator.canShare || !navigator.share) return false;
  try {
    const file = new File([blob], name, { type: blob.type });
    if (!navigator.canShare({ files: [file] })) return false;
    await navigator.share({ files: [file] });
    return true;
  } catch {
    return false;
  }
}

/**
 * 保存产物。返回 'share'=系统分享面板（触屏优先，直达相册）；
 * 'dir'=写入选定目录；'download'=回退浏览器默认下载。
 * 不弹选择器/不请求授权（那些需要手势的事归 prepareArtifactTarget）——这里只查
 * queryPermission（granted 即写），异步补下载链路无手势也工作。
 * opts.skipShare：跳过分享面板（备份 ZIP 用——触屏上先授权 SAVE FOLDER 又弹分享
 * 面板两步 UI 自相矛盾，授权目录永远收不到文件；分享直达相册留给照片/视频）。
 */
export async function saveArtifact(
  name: string,
  src: Blob | string,
  opts?: { skipShare?: boolean },
): Promise<'share' | 'dir' | 'download'> {
  const blob = await toBlob(src);
  if (!opts?.skipShare && (await tryShare(name, blob))) {
    routeCb?.('share', name);
    return 'share';
  }
  let route: 'dir' | 'download' = 'download';
  try {
    const dir = cachedDir ?? (await idbGetDir());
    if (dir) {
      const p = dir as unknown as PermHandle;
      if (await p.queryPermission({ mode: 'readwrite' }) === 'granted') {
        const fh = await dir.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        await w.write(blob);
        await w.close();
        cachedDir = dir;
        route = 'dir';
      } else {
        console.warn('[savefile] permission not granted (not prepared?), fallback', name);
      }
    } else {
      console.warn('[savefile] no dir handle (not prepared/unsupported), fallback', name);
    }
  } catch (e) {
    // 任何异常（句柄失效/写失败）都落兜底，保存动作永不失败——但必须留下线索
    console.warn('[savefile] write error, fallback', name, e);
  }
  if (route === 'download') await anchorDownload(name, blob);
  routeCb?.(route, name);
  return route;
}
