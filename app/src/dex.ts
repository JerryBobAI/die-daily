/**
 * 死法图鉴（LEVEL_SPEC P2-10）：纯展示层，数据 = P1-5 各关 deathsByReason 跨关汇总。
 * 单类累计达阈值（首版 5 次）解锁冷幽默注释一条，五类全收集亮徽章（stunt 彩蛋类
 * 2026-11-14 加入，isComplete 按 DEX_ENTRIES 全表遍历自动含新类）——
 * 挫败感转收集欲：「又死了」与「又解锁一种死法」是同一次操作、情绪反向。
 * 每日关 = 普通关按日期轮换（P2-9 v1），死亡经 doDeath→recordDeath(levelIndex)
 * 同口径计入该 level，无需特殊处理。
 * 锁定态不剧透死法名（name 显示 ???，icon 显示实心剪影——形状隐约可见是收集钩子，
 * 黑影语义「待揭开」而非淡化线稿像渲染故障，2026-11-13 用户裁决）；
 * 入口常显不依赖埋点（2026-11-13 用户裁决：空档看不到入口=收集钩子对新玩家失效）。
 */

import { getAllRecords } from './progress';

export const DEX_THRESHOLD = 5; // 首版解锁阈值（SPEC：单类跨关累计 5 次）

export interface DexEntry {
  reason: string; // 与 doDeath 的 death.reason 枚举一致（spike/head/flip/fall）
  name: string; // 死法名（与死亡章 DEATH_COPY 同口径；锁定态不显示）
  quip: string; // 解锁后的冷幽默注释
  icon: string; // 解锁态：feather 风线性 SVG（stroke 黑白）
  sil: string; // 锁定态：实心剪影 SVG（fill 黑，同形——看得出轮廓猜不出名字）
}

export const DEX_ENTRIES: DexEntry[] = [
  {
    reason: 'spike',
    name: 'SPIKED',
    quip: 'FREE ACUPUNCTURE. THE NEEDLES WON.',
    icon: '<path d="M12 3 L20 21 L4 21 Z"/>',
    sil: '<path d="M12 2 L21 22 L3 22 Z" fill="#111" stroke="none"/>',
  },
  {
    reason: 'head',
    name: 'HEAD DRAG',
    quip: 'THE GROUND WANTED A HUG. YOU OBLIGED.',
    icon: '<circle cx="12" cy="9" r="4"/><path d="M3 21h18"/>',
    sil: '<circle cx="12" cy="9" r="5" fill="#111" stroke="none"/><rect x="3" y="19" width="18" height="3" rx="1.5" fill="#111" stroke="none"/>',
  },
  {
    reason: 'flip',
    name: 'FLIPPED OUT',
    quip: 'GREAT DISMOUNT. JUDGES GIVE IT 0.0.',
    icon: '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
    sil: '<path d="M12 3a9 9 0 1 0 9 9" fill="none" stroke="#111" stroke-width="4.5"/><polygon points="21,8 16,7 20,12" fill="#111" stroke="none"/>',
  },
  {
    reason: 'fall',
    name: 'FELL',
    quip: 'GRAVITY 1 — YOU 0. REMATCH TOMORROW.',
    icon: '<path d="M12 3v14"/><polyline points="6 11 12 17 18 11"/><path d="M3 21h18"/>',
    sil: '<path d="M12 22 L4 11 H9.5 V2 H14.5 V11 H20 Z" fill="#111" stroke="none"/>',
  },
  {
    // 彩蛋特技死（2026-11-14 用户裁决）：用过同按跳跃后摔死（flip/head 分流）——
    // 「主动炫技失败」与「普通翻车」分开收藏，刺/坠落等物理死因不动
    reason: 'stunt',
    name: "STUNT'D",
    quip: 'THE AIRTIME WAS GREAT. EVERYTHING AFTER, LESS SO.',
    icon: '<path d="M3 18 Q12 4 21 18"/><path d="M12 5l1.4 3.2 3.4.5-2.5 2.4.6 3.4-2.9-1.6-2.9 1.6.6-3.4-2.5-2.4 3.4-.5z"/>',
    sil: '<path d="M3 18 Q12 4 21 18" fill="none" stroke="#111" stroke-width="4.5"/><polygon points="12,4 13.8,7.8 18,8.3 14.9,11.2 15.8,15.4 12,13.3 8.2,15.4 9.1,11.2 6,8.3 10.2,7.8" fill="#111" stroke="none"/>',
  },
];

/** 锁定卡占位注释（不剧透死法名，只给收集指引） */
export const DEX_LOCKED_HINT = 'KEEP DYING TO UNLOCK';

/** 跨关累计各死因死亡数（每日关已按 levelIndex 同口径计入，无需特判） */
export function collectDeaths(): Record<string, number> {
  const totals: Record<string, number> = {};
  const levels = getAllRecords();
  for (const k of Object.keys(levels)) {
    const dbr = levels[k].deathsByReason;
    if (!dbr) continue;
    for (const r of Object.keys(dbr)) totals[r] = (totals[r] ?? 0) + dbr[r];
  }
  return totals;
}

/** 是否有 P1-5 埋点数据（任一 level 真实记过死因）——图鉴默认 tab 落点判定（入口已常显） */
export function hasDexData(): boolean {
  const levels = getAllRecords();
  return Object.keys(levels).some((k) => levels[k].deathsByReason !== undefined);
}

/** 全收集：全部死法类型均达阈值（按 DEX_ENTRIES 全表，新增类型自动纳入） */
export function dexComplete(totals: Record<string, number>): boolean {
  return DEX_ENTRIES.every((e) => (totals[e.reason] ?? 0) >= DEX_THRESHOLD);
}
