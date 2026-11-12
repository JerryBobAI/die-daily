/**
 * 设置面板：右上角齿轮按钮 → 弹出音频开关（背景音/车声/音效）+ 保存目录 + 关卡下拉。
 * DOM overlay（z-index 高于死亡/通关卡），偏好 localStorage 持久化；音频未解锁时改偏好、unlock 后生效。
 */
import { artifactDirState, prepareArtifactTarget, saveArtifact } from './savefile';
import { exportProgress } from './progress';
import {
  DEX_ENTRIES,
  DEX_LOCKED_HINT,
  DEX_THRESHOLD,
  collectDeaths,
  dexComplete,
  hasDexData,
} from './dex';
import {
  CLEAR_TYPES,
  CLEAR_LOCKED_HINT,
  CLEAR_THRESHOLD,
  collectClearTypes,
  clearDexComplete,
  hasCleardexData,
} from './cleardex';
import { deathShots, clearShots } from './shots';

const STORE_KEY = 'diedaily-audio-prefs';

type Prefs = { bgm: boolean; engine: boolean; sfx: boolean; shake: boolean };

const DEFAULT_PREFS: Prefs = { bgm: true, engine: true, sfx: true, shake: true };

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {/* 坏数据回默认 */}
  return DEFAULT_PREFS;
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(p));
  } catch {/* 隐私模式写不进就算了 */}
}

const UI_FONT = 'ui-monospace, Menlo, monospace';

/** 行标签左侧小图标（feather 风线性，与齿轮/定格卡按钮同系，2026-11-13 用户反馈） */
const ROW_ICONS: Record<string, string> = {
  bgm: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  engine: '<path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2"/>',
  sfx: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>',
  shake: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  progress: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="3" x2="12" y2="15"/>',
  dex: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/>',
  level: '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/>',
};

function rowIcon(key: string): Node {
  const s = document.createElement('span');
  const body = ROW_ICONS[key] ?? '';
  s.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  s.style.cssText = 'display:inline-flex;vertical-align:-2px;margin-right:6px;';
  return s;
}

/** 图鉴槽位（渲染层中性视图：死亡图鉴/通关图鉴共用一套浮层工厂） */
interface GalleryShot {
  img: string;
  cap: string; // 相册 caption（死亡=LV·速度；通关=LV·速度，同一口径）
}
interface GallerySlot {
  key: string; // data-reason 定位
  count: number; // 历史累计（埋点口径，cap 踢图不减）
  threshold: number;
  unlocked: boolean;
  cover: { img: string; speed: number } | null; // 封面照（无照片回退 SVG——旧档兼容）
  iconSvg: string; // 解锁态线稿
  silSvg: string; // 锁定态实心剪影
  name: string;
  quip: string;
  lockedHint: string;
  shots(): GalleryShot[];
}
/** 图鉴 tab（2026-11-13 用户裁决：一个入口两个 tab——通关图鉴惊险类型稀有，
 *  独立入口的显隐依赖「命中过」埋点，正常玩法长期隐藏=功能不可见） */
interface GalleryTab {
  key: string; // tab 定位（dataset.tab）
  title: string; // tab 文字 + 浮层语义
  badge(): { text: string; done: boolean };
  slots(): GallerySlot[];
  emptyHint: string; // 空相册文案
  hasData(): boolean; // 入口显隐（任一 tab 有数据即显示入口）
}

interface GalleryCfg {
  id: string; // data- 定位前缀：data-<id> / data-<id>-album / data-<id>-entry …
  iconKey: string; // 面板行 icon
  label: string; // 面板行 label
  tabs: GalleryTab[];
}

/**
 * 图鉴浮层工厂（2026-11-13 通关图鉴引入时抽公共件）：图鉴总览层（z-30，槽位卡网格）
 * + 相册二级层（z-31，全部照片）。相册比图鉴大（看照片是主场景，2026-11-13 真机反馈）；
 * 相册网格 auto-fit 自适应（单张占满整行——固定 2 列时右边全空的真机反馈）。
 */
function mountGallery(
  host: HTMLElement,
  panel: HTMLElement,
  collapse: () => void,
  cfg: GalleryCfg,
): { row: HTMLDivElement; open(): void; close(): void } {
  const F = UI_FONT;

  // 图鉴总览层
  const layer = document.createElement('div');
  layer.dataset[cfg.id] = '1'; // 验收脚本定位用
  layer.style.cssText =
    'position:fixed;inset:0;z-index:30;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.45);';
  const card = document.createElement('div');
  card.style.cssText =
    'background:#fff;border:3px solid #111;border-radius:14px;padding:16px;width:calc(100vw - 48px);' +
    'max-width:420px;max-height:80vh;overflow:auto;box-shadow:0 12px 32px rgba(0,0,0,.3);';
  layer.appendChild(card);
  layer.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === layer) close(); // 点遮罩空白关，点卡内不关
  });
  host.appendChild(layer);

  // 相册二级层（z-31 叠图鉴之上）
  const albumLayer = document.createElement('div');
  albumLayer.dataset[`${cfg.id}Album`] = '1'; // 验收脚本定位用
  albumLayer.style.cssText =
    'position:fixed;inset:0;z-index:31;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.45);';
  const albumCard = document.createElement('div');
  albumCard.style.cssText =
    'background:#fff;border:3px solid #111;border-radius:14px;padding:16px;width:calc(100vw - 48px);' +
    'max-width:min(92vw, 680px);max-height:80vh;overflow:auto;box-shadow:0 12px 32px rgba(0,0,0,.3);'; // 相册比图鉴(420)大：看照片是主场景（2026-11-13 真机反馈「两个对话框宽度一样很奇怪」）
  albumLayer.appendChild(albumCard);
  albumLayer.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === albumLayer) albumLayer.style.display = 'none';
  });
  host.appendChild(albumLayer);

  const close = () => {
    layer.style.display = 'none';
    albumLayer.style.display = 'none'; // 图鉴关相册跟着关（相册只在图鉴之上打开）
    viewLayer.style.display = 'none';
  };

  const closeBtn = (dataKey?: string) => {
    const c = document.createElement('div');
    c.textContent = '×';
    c.title = 'Close';
    if (dataKey) c.dataset[dataKey] = '1'; // 验收定位用
    c.style.cssText =
      `font:700 16px/1 ${F};color:#111;width:30px;height:30px;border:2px solid #111;border-radius:7px;` +
      'cursor:pointer;display:flex;align-items:center;justify-content:center;user-select:none;flex:none;'; // 30px：移动端触达下限（2026-11-13 反馈）
    return c;
  };

  // 原图查看层（z-32 叠相册之上）：点缩略图打开——SAVE 按钮下载 + 长按图片存（iOS 惯例兜底）
  const viewLayer = document.createElement('div');
  viewLayer.dataset[`${cfg.id}Viewer`] = '1'; // 验收脚本定位用
  viewLayer.style.cssText =
    'position:fixed;inset:0;z-index:32;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:rgba(0,0,0,.8);padding:16px;';
  viewLayer.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === viewLayer) viewLayer.style.display = 'none'; // 点空白关，点图/按钮不关
  });
  host.appendChild(viewLayer);
  const openViewer = (shot: GalleryShot, slotKey: string, idx: number) => {
    viewLayer.innerHTML = '';
    const im = document.createElement('img');
    im.src = shot.img;
    im.alt = `${slotKey} photo full`;
    im.style.cssText =
      'max-width:min(92vw,720px);max-height:72vh;border:3px solid #fff;border-radius:10px;object-fit:contain;';
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:10px;align-items:center;';
    const save = document.createElement('a');
    save.dataset[`${cfg.id}ViewerSave`] = '1'; // 验收脚本定位用
    save.textContent = '↓ SAVE PHOTO';
    save.download = `diedaily-${slotKey}-${idx + 1}.jpg`;
    save.href = shot.img; // dataURL 直下（桌面存文件；iOS Safari 部分版本退化为长按存图）
    save.style.cssText =
      `font:700 12px/1 ${F};letter-spacing:1px;padding:10px 16px;background:#fff;color:#111;` +
      'border-radius:8px;text-decoration:none;user-select:none;';
    const c = closeBtn();
    c.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      viewLayer.style.display = 'none';
    });
    const hint = document.createElement('span');
    hint.textContent = 'LONG-PRESS TO SAVE';
    hint.style.cssText = `font:700 9px/1 ${F};color:#bbb;letter-spacing:0.5px;`;
    bar.appendChild(save);
    bar.appendChild(c);
    viewLayer.appendChild(im);
    viewLayer.appendChild(bar);
    viewLayer.appendChild(hint);
    viewLayer.style.display = 'flex';
  };

  const openAlbum = (slot: GallerySlot, emptyHint: string) => {
    const shots = slot.shots();
    albumCard.innerHTML = '';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;';
    const title = document.createElement('span');
    title.textContent = `${slot.key.toUpperCase()} · ${shots.length} PHOTOS`;
    title.style.cssText = `font:700 13px/1 ${F};color:#111;letter-spacing:1px;`;
    const c = closeBtn(`${cfg.id}AlbumClose`);
    c.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      albumLayer.style.display = 'none';
    });
    head.appendChild(title);
    head.appendChild(c);
    albumCard.appendChild(head);
    if (shots.length === 0) {
      // 空相册：解锁来自旧档计数（截图功能上线前），还没存过照片
      const empty = document.createElement('div');
      empty.textContent = emptyHint;
      empty.style.cssText = `font:700 11px/1 ${F};color:#8a8a8a;letter-spacing:1px;text-align:center;padding:30px 0;`;
      albumCard.appendChild(empty);
      albumLayer.style.display = 'flex';
      return;
    }
    const grid = document.createElement('div');
    // auto-fit 自适应：1 张占满整行（固定 2 列时单张右半全空——2026-11-13 真机反馈），多张自动排
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit, minmax(170px, 1fr));gap:8px;';
    shots.forEach((s, i) => {
      const cell = document.createElement('div');
      cell.dataset.shot = '1'; // 验收脚本数缩略图用
      cell.style.cssText = 'border:2px solid #111;border-radius:8px;overflow:hidden;cursor:pointer;';
      const im = document.createElement('img');
      im.src = s.img;
      im.alt = `${slot.name} photo`;
      im.style.cssText = 'display:block;width:100%;aspect-ratio:16/10;object-fit:cover;';
      const cap = document.createElement('div');
      cap.textContent = s.cap;
      cap.style.cssText = `font:700 9px/1 ${F};color:#555;letter-spacing:0.5px;padding:5px 6px;border-top:2px solid #111;`;
      cell.appendChild(im);
      cell.appendChild(cap);
      cell.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        openViewer(s, slot.key, i); // 点缩略图 → 原图查看+下载（2026-11-13 用户需求）
      });
      grid.appendChild(cell);
    });
    albumCard.appendChild(grid);
    albumLayer.style.display = 'flex';
  };

  // 当前 tab：默认落「有数据的第一个」（否则只有通关数据时打开看见空死亡册）
  let curTab = Math.max(0, cfg.tabs.findIndex((t) => t.hasData()));

  const render = () => {
    const tab = cfg.tabs[curTab];
    const b = tab.badge();
    card.innerHTML = '';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;';
    // tab 栏：选中黑底白字，未选中描边（文字即 tab 语义，省一层标题）
    const tabsBox = document.createElement('div');
    tabsBox.style.cssText = 'display:flex;gap:6px;flex:1;min-width:0;';
    cfg.tabs.forEach((t, i) => {
      const tb = document.createElement('div');
      tb.dataset.tab = t.key; // 验收脚本切换 tab 用
      tb.textContent = t.title;
      const sel = i === curTab;
      tb.style.cssText =
        `font:700 11px/1 ${F};letter-spacing:0.5px;padding:10px 12px;border-radius:7px;cursor:pointer;` +
        'user-select:none;white-space:nowrap;flex:none;' +
        (sel
          ? `background:#111;color:#fff;border:2px solid #111;`
          : `background:#fff;color:#8a8a8a;border:2px solid #111;`);
      tb.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (curTab !== i) {
          curTab = i;
          render();
        }
      });
      tabsBox.appendChild(tb);
    });
    const badge = document.createElement('span');
    // 长徽章（★ ALL DEATHS COLLECTED ★）在窄屏挤 tab 栏：超宽 ellipsis，高度恒定（tab 切换浮层不跳尺寸）
    if (b.done) {
      badge.textContent = b.text;
      badge.style.cssText = `font:700 10px/1 ${F};color:#fff;background:#111;border:2px solid #111;border-radius:7px;padding:5px 8px;letter-spacing:0.5px;flex:none;max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;`;
    } else {
      badge.textContent = b.text;
      badge.style.cssText = `font:700 10px/1 ${F};color:#8a8a8a;background:#fff;border:2px solid #111;border-radius:7px;padding:5px 8px;letter-spacing:0.5px;flex:none;max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;`;
    }
    const c = closeBtn();
    c.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      close();
    });
    head.appendChild(tabsBox);
    head.appendChild(badge);
    head.appendChild(c);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;';
    for (const s of tab.slots()) {
      const cell = document.createElement('div');
      cell.dataset.reason = s.key; // 验收脚本定位用
      // position:relative：BEST 徽章绝对定位锚。所有卡流内结构必须同构（视觉区16/10+name+quip+num），
      // 否则照片卡/SVG 卡混排时 grid 行高随组合漂移 → 切 tab 浮层高度跳（2026-11-13 用户二次反馈）
      cell.style.cssText = `position:relative;border:2px solid #111;border-radius:10px;padding:10px;background:${s.unlocked ? '#fff' : '#f0f0f0'};`;
      if (s.cover) {
        // 解锁=定格照主视觉（照片即收藏奖励，SVG 线稿退回旧档回退位——2026-11-13 用户反馈「应展示最酷的 OVER 图」）
        const im = document.createElement('img');
        im.dataset.cover = '1'; // 验收脚本定位用
        im.src = s.cover.img;
        im.alt = s.name;
        // 负 margin 满宽溢出 padding 区：照片贴卡沿，上圆角与卡同弧
        im.style.cssText =
          'display:block;width:calc(100% + 20px);margin:-10px -10px 8px;aspect-ratio:16/10;' +
          'object-fit:cover;border-radius:8px 8px 0 0;border-bottom:2px solid #111;';
        const best = document.createElement('div');
        best.textContent = '★ BEST';
        // 绝对定位叠照片左上（贴纸语义）：不占文档流——占流会让照片卡比 SVG 卡高一行，切 tab 浮层高度变
        best.style.cssText = `font:700 9px/1 ${F};color:#fff;background:#111;border-radius:6px;padding:3px 6px;letter-spacing:0.5px;position:absolute;top:16px;left:16px;`;
        cell.appendChild(im);
        cell.appendChild(best);
      } else if (s.unlocked) {
        // 解锁无存照=线稿 SVG 主视觉（存照才是正式封面，线稿是回退位）
        const icon = document.createElement('div');
        icon.innerHTML = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${s.iconSvg}</svg>`;
        // 与照片卡同构：16/10 视觉区（icon 居中）——两 tab 卡等高，切 tab 浮层尺寸不跳（2026-11-13 用户反馈）
        icon.style.cssText =
          'width:calc(100% + 20px);margin:-10px -10px 8px;aspect-ratio:16/10;' +
          'display:flex;align-items:center;justify-content:center;border-radius:8px 8px 0 0;border-bottom:2px solid #111;background:#f7f7f7;';
        cell.appendChild(icon);
      } else {
        // 锁定卡（2026-11-13 用户五次反馈定稿）：无视觉区块/无边线——灰底卡身即背景，
        // 不再有任何顶到卡圆角弧区的子元素（此前灰底块 8px 圆角顶进卡 10px 弧线区盖住边框=缺角）。
        // hint 大字绝对定位**整卡居中**、尽量大；该换行就换行（容器约束宽度自然折行，不挤）。
        // 等高机理：流内保留透明 16/10 spacer（与解锁卡视觉区同盒尺寸，含 2px 透明 border）撑高，
        // 绝对定位层不参与布局——删 spacer 或透明 border 都会让全锁定 tab 矮一截，切 tab 高度跳。
        const spacer = document.createElement('div');
        spacer.style.cssText =
          'width:calc(100% + 20px);margin:-10px -10px 8px;aspect-ratio:16/10;border-bottom:2px solid transparent;';
        cell.appendChild(spacer);
        const lock = document.createElement('div');
        lock.style.cssText =
          'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 12px;';
        const big = document.createElement('span');
        big.textContent = s.lockedHint;
        big.style.cssText = `font:700 16px/1.5 ${F};color:#111;letter-spacing:0.5px;`;
        lock.appendChild(big);
        cell.appendChild(lock);
      }
      const name = document.createElement('div');
      name.dataset.f = 'name'; // 验收定位：照片卡 children 顺序与 SVG 卡不同，按属性读不按索引
      // 锁定名不渲染（??? 已删，2026-11-13 用户反馈）——min-height 保占位：
      // 空 div 无行盒高度塌 0，与解锁卡 13px 差一行 → 切 tab 浮层高度跳
      name.textContent = s.unlocked ? s.name : '';
      name.style.cssText = `font:700 13px/1 ${F};color:#111;letter-spacing:1px;margin-bottom:5px;min-height:13px;`;
      const quip = document.createElement('div');
      quip.dataset.f = 'quip';
      // 锁定态 hint 已上移视觉区做大字主视觉，quip 位空占位（等高）
      quip.textContent = s.unlocked ? s.quip : '';
      // 文字变大（10→11px，锁定 #b0b0b0→#777 提可读性，2026-11-13 用户反馈）；
      // 锁 2 行：任何文案组合下卡流内高度恒定（切 tab 浮层不跳）
      quip.style.cssText = `font:700 11px/1.5 ${F};color:${s.unlocked ? '#555' : '#777'};letter-spacing:0.3px;margin-bottom:6px;min-height:33px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;`;
      const num = document.createElement('div');
      num.dataset.f = 'num';
      // 解锁卡数字=相册照片数（里外一致：×6 点进去就是 6 张，2026-11-13 用户裁决）；
      // 解锁判定仍用埋点历史 count（cap 踢图不减进度）；锁定卡进度口径不变
      num.textContent = s.unlocked ? `×${s.shots().length}` : `${s.count}/${s.threshold}`;
      num.style.cssText = `font:700 11px/1 ${F};color:${s.unlocked ? '#111' : '#8a8a8a'};letter-spacing:1px;`;
      cell.appendChild(name);
      cell.appendChild(quip);
      cell.appendChild(num);
      if (s.unlocked) {
        // 解锁卡可点进相册（锁定卡不可点——先攒满再说）
        cell.title = 'OPEN ALBUM';
        cell.style.cursor = 'pointer';
        cell.addEventListener('pointerdown', (ev) => {
          ev.stopPropagation();
          openAlbum(s, tab.emptyHint);
        });
      }
      grid.appendChild(cell);
    }
    card.appendChild(grid);
  };

  // 面板入口行：无埋点数据先藏（不空跑）；齿轮 open 时重判（数据会话内增长）
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
  row.style.display = cfg.tabs.some((t) => t.hasData()) ? 'flex' : 'none';
  const name = document.createElement('span');
  name.appendChild(rowIcon(cfg.iconKey));
  name.appendChild(document.createTextNode(cfg.label));
  name.style.cssText = `font:700 13px/1 ${F};color:#111;letter-spacing:1px;`;
  const btn = document.createElement('div');
  btn.dataset[`${cfg.id}Entry`] = '1'; // 验收脚本定位用
  btn.style.cssText =
    `font:700 12px/1 ${F};padding:6px 12px;border:2px solid #111;border-radius:7px;cursor:pointer;` +
    'user-select:none;min-width:44px;text-align:center;background:#fff;color:#111;';
  btn.textContent = 'OPEN';
  const open = () => {
    render(); // 每次打开重算：数据新鲜
    collapse(); // 面板收起，浮层接管舞台
    layer.style.display = 'flex';
  };
  btn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    open();
  });
  row.appendChild(name);
  row.appendChild(btn);
  panel.appendChild(row);

  return { row, open, close };
}

export function mountSettings(
  host: HTMLElement,
  audio: { setBgm: (v: boolean) => void; setEngineOn: (v: boolean) => void; setSfx: (v: boolean) => void },
  opts?: { levels?: string[]; onLevelSelect?: (i: number) => void; onShakeToggle?: (v: boolean) => void },
) {
  const prefs = loadPrefs();
  audio.setBgm(prefs.bgm);
  audio.setEngineOn(prefs.engine);
  audio.setSfx(prefs.sfx);

  // 齿轮按钮（内联 SVG：黑白风格，emoji 齿轮会渲染彩色不统一）
  const gear = document.createElement('div');
  gear.title = 'Settings';
  // 与顶栏 DEATHS 同一行（顶栏文字 y=10、行心 ~17.5；按钮 32px → top 2 视觉居中对齐，2026-11-08 用户反馈）
  gear.style.cssText =
    'position:fixed;top:2px;right:10px;z-index:20;width:32px;height:32px;border-radius:9px;' +
    'background:rgba(255,255,255,.92);cursor:pointer;display:flex;align-items:center;justify-content:center;user-select:none;';
  gear.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="#111">' +
    '<path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>';
  host.appendChild(gear);

  // 面板
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:fixed;top:42px;right:10px;z-index:20;background:#fff;border:3px solid #111;border-radius:12px;' +
    'padding:14px;display:none;flex-direction:column;gap:10px;min-width:190px;box-shadow:0 8px 24px rgba(0,0,0,.18);';
  host.appendChild(panel);

  const mkRow = (label: string, key: keyof Prefs) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
    const name = document.createElement('span');
    name.appendChild(rowIcon(key));
    name.appendChild(document.createTextNode(label));
    name.style.cssText = `font:700 13px/1 ${UI_FONT};color:#111;letter-spacing:1px;`;
    const btn = document.createElement('div');
    btn.style.cssText =
      `font:700 12px/1 ${UI_FONT};padding:6px 12px;border:2px solid #111;border-radius:7px;cursor:pointer;user-select:none;min-width:44px;text-align:center;`;
    const paint = () => {
      const on = prefs[key];
      btn.textContent = on ? 'ON' : 'OFF';
      btn.style.background = on ? '#111' : '#fff';
      btn.style.color = on ? '#fff' : '#8a8a8a';
    };
    btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      prefs[key] = !prefs[key];
      savePrefs(prefs);
      paint();
      if (key === 'bgm') audio.setBgm(prefs.bgm);
      if (key === 'engine') audio.setEngineOn(prefs.engine);
      if (key === 'sfx') audio.setSfx(prefs.sfx);
      if (key === 'shake') opts?.onShakeToggle?.(prefs.shake);
    });
    paint();
    row.appendChild(name);
    row.appendChild(btn);
    panel.appendChild(row);
  };

  mkRow('BGM', 'bgm');
  mkRow('ENGINE', 'engine');
  mkRow('SFX', 'sfx');
  mkRow('SHAKE', 'shake');

  // iOS 静音拨片提示：iPhone 侧边静音开启时 Web Audio 扬声器无声（录屏音轨不受影响），
  // 系统层行为代码无法绕过——唯一能做的是告诉用户（2026-11-11 真机实锤）
  if (/iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) {
    const hint = document.createElement('div');
    hint.textContent = 'NO SOUND? FLIP THE MUTE SWITCH';
    hint.style.cssText = `font:700 11px/1.4 ${UI_FONT};color:#8a6d1f;letter-spacing:0.5px;max-width:190px;`;
    panel.appendChild(hint);
  }

  // 保存目录：显示落点状态；点「授权」在手势内补目录权限/弹选择器（Chrome 重载会收权，
  // 保存时权限没批会兜底落浏览器下载目录——这里给用户主动自救入口）
  {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
    const name = document.createElement('span');
    name.appendChild(rowIcon('folder'));
    name.appendChild(document.createTextNode('SAVE FOLDER'));
    name.style.cssText = `font:700 13px/1 ${UI_FONT};color:#111;letter-spacing:1px;`;
    const btn = document.createElement('div');
    btn.style.cssText =
      `font:700 12px/1 ${UI_FONT};padding:6px 12px;border:2px solid #111;border-radius:7px;cursor:pointer;user-select:none;min-width:44px;text-align:center;`;
    const paint = () => {
      const st = artifactDirState();
      btn.textContent = st === 'ok' ? 'OK' : st === 'none' ? 'GRANT' : 'N/A';
      const bad = st !== 'ok';
      btn.style.background = bad ? '#fff' : '#111';
      btn.style.color = bad ? '#b3261e' : '#fff';
    };
    btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (artifactDirState() === 'unsupported') return;
      void prepareArtifactTarget().then(paint); // 手势内补权限/选目录
    });
    paint();
    row.appendChild(name);
    row.appendChild(btn);
    panel.appendChild(row);
  }

  // P1-5 埋点导出：进度/尝试/死因 JSON 落盘——日后上发布平台换上报时字段口径不变
  {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
    const name = document.createElement('span');
    name.appendChild(rowIcon('progress'));
    name.appendChild(document.createTextNode('PROGRESS'));
    name.style.cssText = `font:700 13px/1 ${UI_FONT};color:#111;letter-spacing:1px;`;
    const btn = document.createElement('div');
    btn.style.cssText =
      `font:700 12px/1 ${UI_FONT};padding:6px 12px;border:2px solid #111;border-radius:7px;cursor:pointer;user-select:none;min-width:44px;text-align:center;`;
    btn.textContent = 'EXPORT';
    btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      void prepareArtifactTarget().then(() => {
        const d = new Date();
        const p = (n: number) => String(n).padStart(2, '0');
        void saveArtifact(
          `diedaily-progress-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`,
          exportProgress(),
        );
        btn.textContent = '✓ SAVED';
        setTimeout(() => { btn.textContent = 'EXPORT'; }, 1100);
      });
    });
    row.appendChild(name);
    row.appendChild(btn);
    panel.appendChild(row);
  }

  // 图鉴单入口两 tab（2026-11-13 用户裁决：DEATH/CLEAR 合并——通关惊险类型稀有，
  // 独立入口显隐依赖「命中过」埋点，正常玩法长期隐藏=功能不可见）
  const gallery = mountGallery(host, panel, () => {
    open = false;
    sync();
  }, {
    id: 'dex',
    iconKey: 'dex',
    label: 'DEX',
    tabs: [
      {
        key: 'death',
        title: 'DEATH DEX',
        badge: () => {
          const totals = collectDeaths();
          if (dexComplete(totals)) return { text: '★ ALL DEATHS COLLECTED ★', done: true };
          const n = DEX_ENTRIES.filter((e) => (totals[e.reason] ?? 0) >= DEX_THRESHOLD).length;
          return { text: `COLLECTED ${n}/${DEX_ENTRIES.length}`, done: false };
        },
        slots: () => {
          const totals = collectDeaths();
          return DEX_ENTRIES.map((e) => {
            const count = totals[e.reason] ?? 0;
            const unlocked = count >= DEX_THRESHOLD;
            const shot = unlocked ? deathShots.best(e.reason) : null;
            return {
              key: e.reason,
              count,
              threshold: DEX_THRESHOLD,
              unlocked,
              cover: shot ? { img: shot.img, speed: shot.speed } : null,
              iconSvg: e.icon,
              silSvg: e.sil,
              name: e.name,
              quip: e.quip,
              lockedHint: DEX_LOCKED_HINT,
              shots: () => deathShots.all(e.reason).map((s) => ({ img: s.img, cap: `LV${s.level + 1} · ${s.speed.toFixed(1)} M/S` })),
            };
          });
        },
        emptyHint: 'NO PHOTOS YET — DIE AGAIN',
        hasData: hasDexData,
      },
      {
        key: 'clear',
        title: 'CLEAR DEX',
        badge: () => {
          const totals = collectClearTypes();
          if (clearDexComplete(totals)) return { text: '★ ALL FINISHES COLLECTED ★', done: true };
          const n = CLEAR_TYPES.filter((t) => (totals[t.key] ?? 0) >= CLEAR_THRESHOLD).length;
          return { text: `COLLECTED ${n}/${CLEAR_TYPES.length}`, done: false };
        },
        slots: () => {
          const totals = collectClearTypes();
          return CLEAR_TYPES.map((t) => {
            const count = totals[t.key] ?? 0;
            const unlocked = count >= CLEAR_THRESHOLD;
            const shot = unlocked ? clearShots.best(t.key) : null;
            return {
              key: t.key,
              count,
              threshold: CLEAR_THRESHOLD,
              unlocked,
              cover: shot ? { img: shot.img, speed: shot.speed } : null,
              iconSvg: t.icon,
              silSvg: t.sil,
              name: t.name,
              quip: t.quip,
              lockedHint: CLEAR_LOCKED_HINT,
              shots: () => clearShots.all(t.key).map((s) => ({ img: s.img, cap: `LV${s.level + 1} · ${s.speed.toFixed(1)} M/S` })),
            };
          });
        },
        emptyHint: 'NO PHOTOS YET — FINISH WEIRD',
        hasData: hasCleardexData,
      },
    ],
  });
  const dexRow = gallery.row;

  // 关卡下拉（原顶栏 DEBUG 列表迁入）：选择即跳关，面板收起
  if (opts?.levels?.length && opts.onLevelSelect) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
    const name = document.createElement('span');
    name.appendChild(rowIcon('level'));
    name.appendChild(document.createTextNode('LEVEL'));
    name.style.cssText = `font:700 13px/1 ${UI_FONT};color:#111;letter-spacing:1px;`;
    const sel = document.createElement('select');
    sel.style.cssText = `font:700 12px/1 ${UI_FONT};padding:6px 8px;border:2px solid #111;border-radius:7px;background:#fff;color:#111;cursor:pointer;max-width:120px;`;
    opts.levels.forEach((lv, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `${i + 1} ${lv}`;
      sel.appendChild(o);
    });
    sel.addEventListener('pointerdown', (e) => e.stopPropagation()); // 别触发面板外收起
    sel.addEventListener('change', () => {
      open = false;
      sync();
      opts.onLevelSelect!(Number(sel.value));
    });
    row.appendChild(name);
    row.appendChild(sel);
    panel.appendChild(row);
  }

  let open = false;
  const sync = () => {
    panel.style.display = open ? 'flex' : 'none';
  };
  gear.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    open = !open;
    // 入口显隐每次打开面板重判：数据是会话内增长（真死满阈值后同会话内即可见图鉴），
    // mount 时一次性求值会让新数据永远看不见（headless 验收实锤）
    if (open) {
      // 入口按「任一 tab 有数据」显隐（tab 本身恒显——没数据的 tab 也给看 ??? 槽位=收集钩子）
      dexRow.style.display = hasDexData() || hasCleardexData() ? 'flex' : 'none';
    }
    sync();
  });
  // 点面板外收起（捕获阶段，避免与游戏输入互扰）
  document.addEventListener('pointerdown', (e) => {
    if (open && !panel.contains(e.target as Node) && e.target !== gear) {
      open = false;
      sync();
    }
  });
  sync();
  // 定格卡（死亡/通关）打开时齿轮会与卡片线框重叠，由 Game 控制显隐（2026-11-11 用户反馈）
  return {
    setVisible(visible: boolean): void {
      gear.style.display = visible ? 'flex' : 'none';
      if (!visible && open) { open = false; sync(); } // 藏齿轮时顺带收起面板
      if (!visible) gallery.close(); // 图鉴浮层（含相册）同理不与定格卡同屏
    },
  };
}
