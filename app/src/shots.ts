/**
 * 定格照片收藏存储（图鉴照片化，2026-11-13 用户反馈：「应展示最酷的 OVER 图，点进去看所有图」）。
 * 通用工厂 makeShotStore：死亡图鉴（diedaily-shots-v1）与通关图鉴（diedaily-clearshots-v1）同构复用。
 * 数据源 = canvas 定格帧（PNG 全尺寸 dataURL），压缩成 560px 宽 JPEG 入 localStorage——
 * PNG 原图 1-3MB/张，直存必爆 5MB 配额；压缩后 ~35KB/张，每类 10 张 ×4 类 ≈1.4MB 稳。
 * 「最酷」代理口径 = 定格瞬间车速最快（高速瞬间更壮观；无审美模型，物理量当审美——注释留痕）。
 * 满 CAP 张踢速度最低的：收藏越攒越精，差照片让位（时间线完整性让位于收藏质量）。
 * manual（?scene / --self-test）不落库：脚本跑数不得污染收藏（与 progress 同口径）。
 */

const SHOT_W = 560;
const SHOT_Q = 0.5;

export interface Shot {
  img: string; // JPEG dataURL（560px 宽 q0.5）
  speed: number; // 定格瞬间车速 m/s（最酷排序用）
  level: number; // levelIndex（相册 caption：哪关）
}

/** PNG 全尺寸定格帧 → 560px 宽 JPEG dataURL（异步解码，fire-and-forget 调用） */
function compress(pngUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = SHOT_W / (img.naturalWidth || SHOT_W);
        const c = document.createElement('canvas');
        c.width = SHOT_W;
        c.height = Math.max(1, Math.round((img.naturalHeight || 315) * scale));
        const ctx = c.getContext('2d');
        if (!ctx) return resolve('');
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', SHOT_Q));
      } catch {
        resolve(''); // 压缩失败不落库：收藏缺失好过脏数据
      }
    };
    img.onerror = () => resolve('');
    img.src = pngUrl;
  });
}

/** 每槽位收藏上限（导入清单单槽闸同此值——见 exportzip 的 manifest 校验）。 */
export const SHOT_CAP = 10;

export interface ShotStore {
  /** 落库一张照片（capture*Shot 调用，void fire-and-forget）。manual=true 跳过。 */
  save(pngUrl: string | null, slot: string, speed: number, level: number, manual?: boolean): void;
  /** 相册：该槽位全部照片（入册序≈时间线）。 */
  all(slot: string): Shot[];
  /** 封面：该槽位「最酷」一张 = 车速最快（无图返回 null，卡回退 SVG 版式——旧档兼容）。 */
  best(slot: string): Shot | null;
  /** 清空全部照片（设置面板 RESET DATA 用，与进度归零同步）。 */
  clear(): void;
  /** 恢复某槽位照片（导入 ZIP 用）：替换式快照语义，绕过 save 的 cap/踢图逻辑。
   *  返回是否实写成功（false=配额满未落库——导入统计实写数不虚报）。 */
  restore(slot: string, shots: { img: string; speed: number; level: number }[]): boolean;
}

export function makeShotStore(key: string, cap: number = SHOT_CAP): ShotStore {
  type Data = Record<string, Shot[]>;
  // 代数计数：clear/restore 抬代，save 的异步回调（compress 解码毫秒级不定）发现
  // 代数已变就丢弃——否则 RESET/导入后的「新档」会被在途压缩的旧照片复活污染（2026-11-13 审查）
  let gen = 0;
  const load = (): Data => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Data;
      if (!parsed || typeof parsed !== 'object') return {};
      return parsed;
    } catch {
      return {}; // 坏档当无档：收藏是增强不是核心
    }
  };
  const store: ShotStore = {
    save(pngUrl, slot, speed, level, manual = false) {
      if (manual || !pngUrl) return;
      const g = gen;
      void compress(pngUrl).then((img) => {
        if (!img || g !== gen) return;
        const data = load();
        const list = data[slot] ?? [];
        list.push({ img, speed, level });
        if (list.length > cap) {
          // 踢速度最低的（收藏质量优先；速度相同踢早入册的）
          let worst = 0;
          for (let i = 1; i < list.length; i++) {
            if (list[i].speed < list[worst].speed) worst = i;
          }
          list.splice(worst, 1);
        }
        data[slot] = list;
        try {
          localStorage.setItem(key, JSON.stringify(data));
        } catch {
          // 配额满静默：写失败不影响游戏；下次定格会再试
        }
      });
    },
    all(slot) {
      return load()[slot] ?? [];
    },
    best(slot) {
      const list = store.all(slot);
      if (list.length === 0) return null;
      let best = list[0];
      for (const s of list) if (s.speed > best.speed) best = s;
      return best;
    },
    clear() {
      gen++;
      try {
        localStorage.removeItem(key);
      } catch {
        // storage 被禁上下文（sandboxed iframe 等）removeItem 也可能抛——重置流程不得因单库卡死
      }
    },
    restore(slot, shots) {
      gen++;
      const data = load();
      if (shots.length === 0) delete data[slot];
      else data[slot] = shots;
      try {
        localStorage.setItem(key, JSON.stringify(data));
        return true;
      } catch {
        return false; // 配额满未落库：调用方按实写统计，不虚报成功
      }
    },
  };
  return store;
}

/** 死亡图鉴照片（OVER 定格帧；game.ts captureDeathShot 落库） */
export const deathShots = makeShotStore('diedaily-shots-v1');

/** 通关图鉴照片（惊险通关定格帧；game.ts captureClearShot 落库） */
export const clearShots = makeShotStore('diedaily-clearshots-v1');
