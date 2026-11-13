/**
 * 通关图鉴（2026-11-13 用户需求）：收藏「惊险/奇葩的通关瞬间」——快 OVER 了才过旗、
 * 头朝下过旗、腾空怪姿态过旗。与死法图鉴（dex.ts）同构，但槽位是**动态类型表**：
 * 每个类型 = 一条物理判定器（碰旗瞬间的车体姿态），加类型只动 CLEAR_TYPES 不动 UI。
 * 命中判定可叠加（腾空+歪姿态同时进两本相册）——一照多册，惊险维度本就正交。
 * 计数口径与死亡图鉴对称：per-level 埋点 clearTypes 历史累计（照片只是视觉层，cap 踢图不减计数）。
 * 阈值 3（<死法的 5）：惊险通关比死亡稀有，正常骑法碰不到这些姿态。
 */

import { getAllRecords } from './progress';

export const CLEAR_THRESHOLD = 3;

/** 碰旗瞬间车体姿态（game.ts consumeClear 分支抓拍） */
export interface ClearPose {
  air: boolean; // 是否腾空
  height: number; // 离旗点高度 m（腾空类判定的防误判余量）
  angle: number; // 归一化车身角 deg（[-180,180]，0=水平前进，负=低头）
  speed: number; // 车速 m/s
  hopped: boolean; // 本次尝试用过同按跳跃（彩蛋历程量，2026-11-14）
  spinTurns: number; // 本次尝试累计转体整圈数（|planck 累计角|/2π，彩蛋历程量）
}

export interface ClearType {
  key: string;
  name: string;
  quip: string;
  icon: string; // 解锁态：feather 风线性 SVG（stroke 黑白）
  sil: string; // 锁定态：实心剪影 SVG（同形——看得出轮廓猜不出名字）
  test(p: ClearPose): boolean;
}

export const CLEAR_TYPES: ClearType[] = [
  {
    key: 'flying',
    name: 'FLYING FINISH',
    quip: 'LANDING GEAR OPTIONAL. STYLE MANDATORY.',
    icon: '<path d="M22 2 L11 13"/><path d="M22 2 L15 22 L11 13 L2 9 Z"/>',
    sil: '<polygon points="22,2 15,22 11,13 2,9" fill="#111" stroke="none"/>',
    // 腾空且离旗点 0.8m+：真飞跃（小颠簸/微台阶弹起不算）
    test: (p) => p.air && p.height > 0.8,
  },
  {
    key: 'headfirst',
    name: 'HEADFIRST',
    quip: 'ARRIVED NOSE-FIRST. COMMITTED TO THE BIT.',
    icon: '<circle cx="12" cy="6" r="3"/><path d="M12 9 L7 18"/><path d="M3 21h18"/>',
    sil: '<circle cx="12" cy="6" r="4" fill="#111" stroke="none"/><path d="M12 9 L7 18" fill="none" stroke="#111" stroke-width="4.5"/><rect x="3" y="19" width="18" height="3" rx="1.5" fill="#111" stroke="none"/>',
    // 低头 50°+ 但还没到翻覆：俯冲过旗
    test: (p) => p.angle <= -50 && p.angle >= -120,
  },
  {
    key: 'wheelie',
    name: 'WHEELIE IN',
    quip: 'CROSSED THE LINE ON ONE WHEEL. SHOW-OFF.',
    icon: '<circle cx="6" cy="18" r="3"/><path d="M6 18 L17 7"/><path d="M3 21h18"/>',
    sil: '<circle cx="6" cy="18" r="4" fill="#111" stroke="none"/><path d="M6 18 L17 7" fill="none" stroke="#111" stroke-width="4.5"/><rect x="3" y="19" width="18" height="3" rx="1.5" fill="#111" stroke="none"/>',
    // 翘头 40°+：后轮单轮滚过旗
    test: (p) => p.angle >= 40 && p.angle <= 120,
  },
  {
    key: 'upside',
    name: 'UPSIDE-DOWN',
    quip: 'TECHNICALLY ALIVE. THE PHYSICS ENGINE DISAGREES.',
    icon: '<circle cx="12" cy="18" r="3"/><path d="M12 15 L12 6"/><path d="M3 3h18"/>',
    sil: '<circle cx="12" cy="18" r="4" fill="#111" stroke="none"/><rect x="10.5" y="6" width="3" height="9" rx="1.5" fill="#111" stroke="none"/><rect x="3" y="2" width="18" height="3" rx="1.5" fill="#111" stroke="none"/>',
    // 车身角超 120°：已越过 flip 判死线（±100°），再撑 1.5s 就是死——「快 OVER 还过了」极端款
    test: (p) => Math.abs(p.angle) > 120,
  },
  {
    // 彩蛋类（2026-11-14 用户裁决）：用过同按跳跃且腾空过旗——跳着撞线
    key: 'hop',
    name: 'HOP FINISH',
    quip: 'WHY RIDE WHEN YOU CAN FLY?',
    icon: '<path d="M3 17 Q12 3 21 17"/><circle cx="4" cy="19" r="1.6"/><circle cx="20" cy="19" r="1.6"/>',
    sil: '<path d="M3 17 Q12 3 21 17" fill="none" stroke="#111" stroke-width="4.5"/><circle cx="4" cy="19" r="2.4" fill="#111" stroke="none"/><circle cx="20" cy="19" r="2.4" fill="#111" stroke="none"/>',
    test: (p) => p.hopped && p.air,
  },
  {
    // 彩蛋类：本次尝试累计转体 ≥1 整圈后还活着过旗——转完一圈照样赢
    key: 'spin',
    name: 'FULL SPIN',
    quip: '360° OF PURE UNNECESSARY STYLE.',
    icon: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
    sil: '<path d="M21 12a9 9 0 1 1-2.6-6.4" fill="none" stroke="#111" stroke-width="4.5"/><polygon points="21,2 15,4 19,8" fill="#111" stroke="none"/>',
    test: (p) => p.spinTurns >= 1,
  },
];

/** 锁定卡占位注释（不剧透类型名——「差点死掉却过了」点题即钩子，2026-11-13 用户选 B） */
export const CLEAR_LOCKED_HINT = "ALMOST DIED AND STILL MADE IT? THAT'S A CARD.";

/** 碰旗姿态 → 命中的类型 key 列表（可叠加：腾空+歪姿态同照进多册） */
export function judgeClearTypes(p: ClearPose): string[] {
  return CLEAR_TYPES.filter((t) => t.test(p)).map((t) => t.key);
}

/** 跨关累计各类型命中数（与 dex.collectDeaths 同口径） */
export function collectClearTypes(): Record<string, number> {
  const totals: Record<string, number> = {};
  const levels = getAllRecords();
  for (const k of Object.keys(levels)) {
    const ct = levels[k].clearTypes;
    if (!ct) continue;
    for (const r of Object.keys(ct)) totals[r] = (totals[r] ?? 0) + ct[r];
  }
  return totals;
}

/** 是否有通关图鉴埋点数据（图鉴默认 tab 落点判定，与 hasDexData 同口径；入口已常显） */
export function hasCleardexData(): boolean {
  const levels = getAllRecords();
  return Object.keys(levels).some((k) => levels[k].clearTypes !== undefined);
}

/** 全收集：所有已知类型均达阈值 */
export function clearDexComplete(totals: Record<string, number>): boolean {
  return CLEAR_TYPES.every((t) => (totals[t.key] ?? 0) >= CLEAR_THRESHOLD);
}
