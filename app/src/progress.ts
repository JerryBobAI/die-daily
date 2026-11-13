/**
 * 进度持久化：localStorage `diedaily-progress-v1`。
 * per-level 记录三目标：过关(cleared)、0 死(zeroDone)、够快(parDone)，及最佳成绩(bestDeaths/bestTime)。
 * best 取 min：只有比历史最好更省死亡/更快才更新；zero/par 是达成即立的布尔。
 * 手动模式（?scene / --self-test，opts.manual）不写——脚本跑数不得污染真人成绩。
 */

export interface LevelRecord {
  cleared: boolean;
  bestDeaths: number;
  bestTime: number; // 秒
  zeroDone: boolean;
  parDone: boolean;
  /** P1-5 埋点：尝试次数（loadLevel 每次 +1，含死亡重开）与死因分布——退出原因分析用 */
  attempts?: number;
  deathsByReason?: Record<string, number>;
  /** 通关图鉴埋点（cleardex）：惊险通关类型命中分布（历史累计——照片只是视觉层，cap 踢图不减计数） */
  clearTypes?: Record<string, number>;
}

const KEY = 'diedaily-progress-v1';

type ProgressData = { levels: Record<string, LevelRecord> };

function load(): ProgressData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { levels: {} };
    const parsed = JSON.parse(raw) as ProgressData;
    if (!parsed || typeof parsed !== 'object' || !parsed.levels) return { levels: {} };
    return parsed;
  } catch {
    return { levels: {} }; // 坏档当无档：不因脏数据崩游戏
  }
}

function save(data: ProgressData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // 无痕模式配额满等写失败静默：进度是增强不是核心
  }
}

/** 通关结算：写入/合并本关记录。manual=true 时跳过（自测脚本不进成绩单）。 */
export function recordClear(
  levelIndex: number,
  deaths: number,
  time: number,
  parTime?: number,
  manual = false,
): LevelRecord | null {
  if (manual) return null;
  const data = load();
  const cur = data.levels[String(levelIndex)];
  // spread 保留埋点字段（attempts/deathsByReason）：通关覆写不得清零图鉴/退出原因分析
  // 累计（P2-10 审查实锤——死与通关是同关标准先后序列，覆写丢字段=已解锁卡锁回）
  const rec: LevelRecord = {
    ...cur,
    cleared: true,
    bestDeaths: Math.min(cur?.bestDeaths ?? Infinity, deaths),
    bestTime: Math.min(cur?.bestTime ?? Infinity, time),
    zeroDone: (cur?.zeroDone ?? false) || deaths === 0,
    parDone: (cur?.parDone ?? false) || (parTime !== undefined && time <= parTime),
  };
  data.levels[String(levelIndex)] = rec;
  save(data);
  return rec;
}

/** 读单关记录；无记录返回 undefined。 */
export function getLevelRecord(levelIndex: number): LevelRecord | undefined {
  return load().levels[String(levelIndex)];
}

/** 埋点：开始一次尝试（loadLevel 调用，含死亡重开）。
 *  只增改埋点字段——best 未设定时不得写 Infinity（JSON.stringify 会变 null 污染存档）。 */
export function recordAttempt(levelIndex: number, manual = false): void {
  if (manual) return;
  const data = load();
  const cur = data.levels[String(levelIndex)];
  data.levels[String(levelIndex)] = { ...cur, attempts: (cur?.attempts ?? 0) + 1 };
  save(data);
}

/** 埋点：死亡按原因累加（doDeath 调用）。 */
export function recordDeath(levelIndex: number, reason: string, manual = false): void {
  if (manual) return;
  const data = load();
  const cur = data.levels[String(levelIndex)];
  const dbr = { ...cur?.deathsByReason };
  dbr[reason] = (dbr[reason] ?? 0) + 1;
  data.levels[String(levelIndex)] = { ...cur, deathsByReason: dbr };
  save(data);
}

/** 埋点：惊险通关类型命中累加（cleared 分支调用，一照可命中多类）。 */
export function recordClearTypes(levelIndex: number, types: string[], manual = false): void {
  if (manual || types.length === 0) return;
  const data = load();
  const cur = data.levels[String(levelIndex)];
  const ct = { ...cur?.clearTypes };
  for (const t of types) ct[t] = (ct[t] ?? 0) + 1;
  data.levels[String(levelIndex)] = { ...cur, clearTypes: ct };
  save(data);
}

/** 读全部关卡记录（图鉴跨关汇总 P2-10 + 导出 ZIP 共用，单一数据源保证口径一致）。 */
export function getAllRecords(): Record<string, LevelRecord> {
  return load().levels;
}

/** 清空全部进度（设置面板 RESET DATA 用）：成绩/埋点/图鉴计数一并归零，全新档。 */
export function clearProgress(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // storage 被禁上下文（sandboxed iframe 等）removeItem 也可能抛——重置流程不得因单库卡死
  }
}

/** 恢复进度（导入 ZIP 用）：整体覆盖=快照语义。先全量校验再写——坏包整体拒绝，
 *  不留半包（半包比没档更难排查）。返回 false=数据不合法或写入失败。
 *  成绩/埋点字段全部可选缺失：纯埋点关（recordAttempt/recordDeath 先于通关写入）
 *  本来就只有 attempts——缺失=未设定，与运行态一致（recordClear 的 ?? 兜底）；
 *  存在的字段必须类型合法（手改坏包仍拒）。2026-11-13 实锤：导出器原样吐纯
 *  埋点关，旧版必填校验把自家包拒成 BAD FILE。
 *  数值必须 finite 且非负：1e999 经 JSON.parse 得 Infinity（typeof 过关）但
 *  stringify 落库变 null，读回 Math.min(null,...)=0 把 best 永久钳 0；
 *  deathsByReason/clearTypes 的 value 同查——字符串混入会在图鉴求和时拼接，
 *  永久污染解锁计数（2026-11-13 审查）。 */
export function restoreProgress(levels: unknown): boolean {
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return false;
  const src = levels as Record<string, unknown>;
  const okBool = (v: unknown) => typeof v === 'boolean';
  const okNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const okMap = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  const okCounts = (v: unknown) => okMap(v) && Object.values(v as Record<string, unknown>).every(okNum);
  for (const k of Object.keys(src)) {
    const r = src[k];
    if (!okMap(r)) return false;
    const v = r as Record<string, unknown>;
    if ('cleared' in v && !okBool(v.cleared)) return false;
    if ('bestDeaths' in v && !okNum(v.bestDeaths)) return false;
    if ('bestTime' in v && !okNum(v.bestTime)) return false;
    if ('zeroDone' in v && !okBool(v.zeroDone)) return false;
    if ('parDone' in v && !okBool(v.parDone)) return false;
    if ('attempts' in v && !okNum(v.attempts)) return false;
    if ('deathsByReason' in v && !okCounts(v.deathsByReason)) return false;
    if ('clearTypes' in v && !okCounts(v.clearTypes)) return false;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ levels: src }));
  } catch {
    return false; // 配额满/隐私模式写失败：未落库不算导入成功，UI 报错而非虚报
  }
  return true;
}
