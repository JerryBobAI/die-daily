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
  const rec: LevelRecord = {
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
