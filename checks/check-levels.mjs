#!/usr/bin/env node
/**
 * 关卡静态校验器（LEVEL_SPEC P0-3 红线门禁）
 *
 * 用法：
 *   node checks/check-levels.mjs                   # 检查（软违例走 baseline 白名单豁免）
 *   node checks/check-levels.mjs --update-baseline # 固化当前软违例为基线
 *   node checks/check-levels.mjs --selfcheck      # 注入违例数据证明检测有效
 *
 * 规则（口径来自 levels.ts 红线注释）：
 *   ① junction：相邻连接段坡度转折大 >5° 报警；软违例走 baseline 豁免已验证段
 *   ② spike-depth：刺带沉深 <1.5m=路面刺；贴近平段(|斜率|<3°)→硬违例（平地放刺=死路），贴斜路→警告
 *   ③ runup：gap 宽 vs 起跳前累计补速长比值 <1.8 → 警告（静态分析看不到速度，只提示人工复核）
 *   ④ flag：x 处无表面（硬）/ 落在刺带内（硬）/ 与表面差 >0.3m 警告（旗杆悬空教训）
 */
import { LEVELS, surfaceYAt } from '../app/src/levels.ts';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = join(__dirname, 'redline-baseline.json');
const SPIKE_POOL_MIN_DEPTH = 1.5; // ≥1.5m 沉深判池刺（坠落惩罚），否则路面刺
const FLAT_DEG = 3; // |斜率|<3° 判近平段
const JUNCTION_MAX = 5; // 相邻段转折差 >5° 报警
const RUNUP_RATIO = 1.8; // 补速长/gap宽 <1.8 提示人工复核（6.5m gap 需 ≥12m 口径）
const FLAG_STALE_TOL = 0.3;

const deg = (rad) => (rad * 180) / Math.PI;
const slopeDeg = (seg) => deg(Math.atan2(seg[3] - seg[1], seg[2] - seg[0]));

/** surfaceYAt 的哨兵是 -1e9（有限数，Number.isFinite 滤不掉），<-1e8 视为无表面 → NaN */
function groundAt(def, x) {
  const y = surfaceYAt(def, x);
  return y > -1e8 ? y : NaN;
}

/** 刺带沉深：segments 断点定位坑口，坑口外表面与刺带 y 之差。
 *  刺带端点内缩于坑口（刺不悬空伸出），断点才是坑口真位置。 */
function spikeDepth(def, sp) {
  const xs = [...new Set(def.segments.flatMap((s) => [s[0], s[2]]))].sort((a, b) => a - b);
  const bl = Math.max(...xs.filter((x) => x <= sp[0]));
  const br = Math.min(...xs.filter((x) => x >= sp[1]));
  const yL = groundAt(def, bl - 0.01);
  const yR = groundAt(def, br + 0.01);
  const ys = [yL, yR].filter(Number.isFinite); // 坑口外可能是深渊（gap 空隙），无表面哨兵不得进 min
  if (ys.length === 0) return NaN; // 两侧皆深渊=悬空刺带，调用方按人工复核处理
  return Math.min(...ys) - sp[2];
}

/** 覆盖 x 的段中表面 y 最贴近 refY 的段（刺贴着的那段，供斜率判定） */
function segUnder(def, x, refY) {
  let best = null;
  let bestD = Infinity;
  for (const s of def.segments) {
    if (x >= Math.min(s[0], s[2]) && x <= Math.max(s[0], s[2])) {
      const sy = s[1] + ((s[3] - s[1]) * (x - s[0])) / (s[2] - s[0] || 1e-9);
      const d = Math.abs(sy - refY);
      if (d < bestD) {
        best = s;
        bestD = d;
      }
    }
  }
  return best;
}

/** 单关全规则扫描。软违例带结构化 key（baseline 白名单豁免），硬违例无豁免。 */
function runRules(def, levelIndex, baseline) {
  const soft = []; // { key, msg }
  const hard = [];
  const L = `L${levelIndex + 1}`;
  const segs = [...def.segments].sort((a, b) => a[0] - b[0]);

  // ① junction：连接段（x 连续）坡度转折差
  for (let k = 0; k < segs.length - 1; k++) {
    const a = segs[k];
    const b = segs[k + 1];
    if (Math.abs(a[2] - b[0]) > 0.05) continue; // x 不连续（坑壁/gap）不构成转折
    const diff = Math.abs(slopeDeg(b) - slopeDeg(a));
    if (diff <= JUNCTION_MAX) continue;
    const key = `${L}:${k}-${k + 1}`;
    if (baseline.junction?.[key] !== undefined) continue; // 已验证段豁免
    soft.push({ key, msg: `${L} junction 段${k}->${k + 1} 转折差 ${diff.toFixed(1)}° >${JUNCTION_MAX}°` });
  }

  // ② spike-depth：池刺 OK；路面刺看承载段斜率
  for (const sp of def.spikes) {
    const depth = spikeDepth(def, sp);
    if (!Number.isFinite(depth)) {
      soft.push({ key: `${L}:spike-void@${sp[0]}`, msg: `${L} spike [${sp}] 两侧皆深渊，人工复核` });
      continue;
    }
    if (depth >= SPIKE_POOL_MIN_DEPTH) continue;
    const mid = (sp[0] + sp[1]) / 2;
    const host = segUnder(def, mid, sp[2]);
    if (!host) {
      soft.push({ key: `${L}:spike-host@${mid}`, msg: `${L} spike [${sp}] 找不到承载段，人工复核` });
      continue;
    }
    const slope = slopeDeg(host);
    const info = `沉深${depth.toFixed(1)}m 斜率${slope.toFixed(1)}°`;
    if (Math.abs(slope) < FLAT_DEG) {
      hard.push(`${L} spike [${sp}] 平路段贴面刺（${info}）= 死路`);
    } else {
      soft.push({ key: `${L}:spike-slope@${mid}`, msg: `${L} spike [${sp}] 斜路贴面刺（${info}），复核可跳性` });
    }
  }

  // ③ runup：gap 宽 vs 往回累计补速长
  for (let k = 0; k < segs.length - 1; k++) {
    const a = segs[k];
    const b = segs[k + 1];
    const gap = b[0] - a[2];
    if (gap <= 0.5) continue;
    let runup = a[2] - a[0];
    for (let j = k - 1; j >= 0; j--) {
      const prev = segs[j];
      if (Math.abs(prev[2] - segs[j + 1][0]) > 0.05) break; // 再往前断开就停
      runup += prev[2] - prev[0];
    }
    const ratio = runup / gap;
    if (ratio >= RUNUP_RATIO) continue;
    const key = `${L}:runup@${b[0]}`;
    if (baseline.runup?.[key] !== undefined) continue;
    soft.push({ key, msg: `${L} gap@${b[0]} 宽${gap.toFixed(1)}m 补速${runup.toFixed(1)}m 比值${ratio.toFixed(2)} <${RUNUP_RATIO}，复核射程` });
  }

  // ④ flag：无表面 / 刺带内 / 悬空
  const f = def.flag;
  const fy = groundAt(def, f.x);
  if (!Number.isFinite(fy)) {
    hard.push(`${L} flag@${f.x} 处无地形表面`);
  } else {
    const inSpike = def.spikes.some((sp) => f.x >= sp[0] - 0.3 && f.x <= sp[1] + 0.3);
    if (inSpike) hard.push(`${L} flag@${f.x} 落在刺带内`);
    const stale = fy - f.y;
    if (Math.abs(stale) > FLAG_STALE_TOL && baseline.flagStale?.[L] === undefined) {
      soft.push({ key: L, msg: `${L} flag.y 与表面差 ${stale.toFixed(2)}m >${FLAG_STALE_TOL}，复核旗杆悬空` });
    }
  }

  return { soft, hard };
}

function loadBaseline() {
  if (!existsSync(BASELINE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

/** 固化现状：空 baseline 全量扫描，软违例按 key 归档 */
function buildBaseline(levels) {
  const base = { junction: {}, runup: {}, flagStale: {} };
  levels.forEach((def, i) => {
    for (const v of runRules(def, i, {}).soft) {
      if (v.key.includes(':runup@')) {
        base.runup[v.key] = true;
      } else if (v.key === `L${i + 1}`) {
        base.flagStale[v.key] = true;
      } else {
        base.junction[v.key] = true; // junction(n-n) 与 spike 散违例都归 junction 桶（key 唯一即可）
      }
    }
  });
  return base;
}

function main() {
  const updating = process.argv.includes('--update-baseline');
  const selfcheck = process.argv.includes('--selfcheck');
  let baseline = selfcheck ? {} : loadBaseline();
  if (updating) {
    baseline = buildBaseline(LEVELS); // 固化即自证：用它重扫应零软违例
    writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`baseline 已固化 -> ${BASELINE_PATH}`);
  }
  const levels = selfcheck ? injectViolations(LEVELS) : LEVELS;
  const all = [];
  levels.forEach((def, i) => {
    const { soft, hard } = runRules(def, i, baseline);
    for (const v of soft) all.push(`WARN  ${v.msg}`);
    for (const h of hard) all.push(`ERROR ${h}`);
  });
  if (all.length === 0) {
    console.log(`check-levels: 全部 ${LEVELS.length} 关零违例`);
    process.exit(0);
  }
  for (const line of all) console.log(line);
  const hardCount = all.filter((l) => l.startsWith('ERROR')).length;
  if (selfcheck) {
    const ok = hardCount >= 2 && all.length >= 4;
    console.log(ok ? 'selfcheck PASS: 注入的违例全部检出' : 'selfcheck FAIL: 检出不全');
    process.exit(ok ? 0 : 1);
  }
  process.exit(hardCount > 0 ? 1 : 0);
}

// 违例注入：验证检测器本身有效（对 clone 注入，不动原数据）
function injectViolations(levels) {
  const c = levels.map((d) => ({ ...d, segments: [...d.segments], spikes: [...d.spikes] }));
  // L1 平路贴面刺（应报 spike 平路硬违例）
  c[0].spikes.push([20, 22, 0]);
  // L1 flag 移进深渊（应报 flag 无表面硬违例）
  c[0].flag = { x: 200, y: 0 };
  // L1 追加大转折段（应报 junction 软违例——selfcheck 无 baseline 必报）
  c[0].segments.push([52, 0, 55, 3]);
  return c;
}

main();
