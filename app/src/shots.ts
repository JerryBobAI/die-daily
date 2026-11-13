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

export interface ShotStore {
  /** 落库一张照片（capture*Shot 调用，void fire-and-forget）。manual=true 跳过。 */
  save(pngUrl: string | null, slot: string, speed: number, level: number, manual?: boolean): void;
  /** 相册：该槽位全部照片（入册序≈时间线）。 */
  all(slot: string): Shot[];
  /** 封面：该槽位「最酷」一张 = 车速最快（无图返回 null，卡回退 SVG 版式——旧档兼容）。 */
  best(slot: string): Shot | null;
  /** 是否有任何照片（决定图鉴入口显隐）。 */
  any(): boolean;
  /** 清空全部照片（设置面板 RESET DATA 用，与进度归零同步）。 */
  clear(): void;
  /** 恢复某槽位照片（导入 ZIP 用）：替换式快照语义，绕过 save 的 cap/踢图逻辑。 */
  restore(slot: string, shots: { img: string; speed: number; level: number }[]): void;
}

export function makeShotStore(key: string, cap: number): ShotStore {
  type Data = Record<string, Shot[]>;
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
      void compress(pngUrl).then((img) => {
        if (!img) return;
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
    any() {
      return Object.keys(load()).length > 0;
    },
    clear() {
      localStorage.removeItem(key);
    },
    restore(slot, shots) {
      const data = load();
      if (shots.length === 0) delete data[slot];
      else data[slot] = shots;
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch {
        // 配额满静默：恢复是增强不是核心
      }
    },
  };
  return store;
}

/** 死亡图鉴照片（OVER 定格帧；game.ts captureDeathShot 落库） */
export const deathShots = makeShotStore('diedaily-shots-v1', 10);

/** 通关图鉴照片（惊险通关定格帧；game.ts captureClearShot 落库） */
export const clearShots = makeShotStore('diedaily-clearshots-v1', 10);
