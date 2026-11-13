/**
 * 全量导出 ZIP（2026-11-13 用户需求：JSON+图鉴照片一个包）：
 *   progress.json —— 成绩/埋点（原 exportProgress 口径）+ photos 清单（文件名↔槽位对照）
 *   photos/death-{slot}-{n}.jpg / photos/clear-{slot}-{n}.jpg —— 图鉴相册照片
 * 照片是已压缩 JPEG，STORE（level 0）打包省 CPU；JSON 走 deflate。
 * 空照片/空档也出包（只有 progress.json），导出动作永不失败。
 */
import { zipSync, strToU8, unzipSync } from 'fflate';
import { getAllRecords, restoreProgress } from './progress';
import { DEX_ENTRIES } from './dex';
import { CLEAR_TYPES } from './cleardex';
import { deathShots, clearShots } from './shots';

/** dataURL(data:image/jpeg;base64,...) → 二进制；非 dataURL/坏格式返回 null */
function dataUrlBytes(u: string): Uint8Array | null {
  const m = /^data:[^,]*;base64,(.*)$/s.exec(u);
  if (!m) return null;
  const bin = atob(m[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface ExportPhoto {
  file: string; // 包内路径 photos/…
  store: 'death' | 'clear';
  slot: string;
  speed: number;
  level: number;
}

/** 组装导出包。照片字段坏（非 dataURL）跳过该张，不炸整包。 */
export function buildExportZip(): Uint8Array {
  // 注：不做 per-file STORE——fflate 的 per-file options 会被 TS 解析成嵌套目录类型，
  // JPEG 再走一遍 deflate 的开销在毫秒级（fflate 本身够快），不值得类型纠缠
  const files: Record<string, Uint8Array> = {};
  const photos: ExportPhoto[] = [];

  const collect = (store: 'death' | 'clear', slots: string[], all: (s: string) => { img: string; speed: number; level: number }[]) => {
    for (const slot of slots) {
      all(slot).forEach((s, i) => {
        const bytes = dataUrlBytes(s.img);
        if (!bytes) return;
        const file = `photos/${store}-${slot}-${i + 1}.jpg`;
        files[file] = bytes;
        photos.push({ file, store, slot, speed: s.speed, level: s.level });
      });
    }
  };
  collect('death', DEX_ENTRIES.map((e) => e.reason), (s) => deathShots.all(s));
  collect('clear', CLEAR_TYPES.map((t) => t.key), (s) => clearShots.all(s));

  const json = JSON.stringify(
    { exportedAt: new Date().toISOString(), levels: getAllRecords(), photos },
    null,
    2,
  );
  files['progress.json'] = strToU8(json);

  return zipSync(files);
}

function bytesToBase64(u: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000; // 分块规避 String.fromCharCode.apply 栈深限制
  for (let i = 0; i < u.length; i += CHUNK) {
    s += String.fromCharCode(...u.subarray(i, i + CHUNK));
  }
  return btoa(s);
}

export interface ImportResult {
  levels: number;
  photos: number;
}

/**
 * 导入导出包（快照覆盖）：先解包+全量校验，全部合法才统一写入——坏包整体
 * 拒绝不留半包。清单与包内文件不一致 / slot 不在图鉴枚举内 = 坏包。
 * 抛 Error=拒绝（未写任何数据）；成功返回写入统计。
 */
export function importArchiveZip(bytes: Uint8Array): ImportResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes) as Record<string, Uint8Array>;
  } catch {
    throw new Error('not a zip');
  }
  const jsonBytes = files['progress.json'];
  if (!jsonBytes) throw new Error('progress.json missing');
  let parsed: { levels?: unknown; photos?: ExportPhoto[] };
  try {
    parsed = JSON.parse(new TextDecoder().decode(jsonBytes));
  } catch {
    throw new Error('progress.json malformed');
  }

  // 照片先全部解出（清单驱动，包内多余文件忽略），任何一张对不上即坏包
  const legalSlots = new Set<string>([...DEX_ENTRIES.map((e) => e.reason), ...CLEAR_TYPES.map((t) => t.key)]);
  const grouped = new Map<string, { img: string; speed: number; level: number }[]>();
  let photoCount = 0;
  for (const p of parsed.photos ?? []) {
    if ((p.store !== 'death' && p.store !== 'clear') || !legalSlots.has(p.slot)) {
      throw new Error(`illegal photo slot: ${p.store}/${p.slot}`);
    }
    const b = files[p.file];
    if (!b) throw new Error(`photo missing in zip: ${p.file}`);
    const k = `${p.store}/${p.slot}`;
    const list = grouped.get(k) ?? [];
    list.push({ img: `data:image/jpeg;base64,${bytesToBase64(b)}`, speed: p.speed, level: p.level });
    grouped.set(k, list);
    photoCount++;
  }

  // 进度校验在 restoreProgress 内；false=不合法，抛错拒绝（此刻尚未写任何东西）
  const levelCount = Object.keys((parsed.levels ?? {}) as object).length;
  if (!restoreProgress(parsed.levels)) throw new Error('levels malformed');

  for (const [k, list] of grouped) {
    const [store, slot] = k.split('/');
    (store === 'death' ? deathShots : clearShots).restore(slot, list);
  }
  return { levels: levelCount, photos: photoCount };
}
