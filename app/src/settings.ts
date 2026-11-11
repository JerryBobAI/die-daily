/**
 * 设置面板：右上角齿轮按钮 → 弹出音频开关（背景音/车声/音效）+ 保存目录 + 关卡下拉。
 * DOM overlay（z-index 高于死亡/通关卡），偏好 localStorage 持久化；音频未解锁时改偏好、unlock 后生效。
 */
import { artifactDirState, prepareArtifactTarget, saveArtifact } from './savefile';
import { exportProgress } from './progress';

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
    'position:fixed;top:2px;right:10px;z-index:20;width:32px;height:32px;border:3px solid #111;border-radius:9px;' +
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
    name.textContent = label;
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
    name.textContent = 'SAVE FOLDER';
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
    name.textContent = 'PROGRESS';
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

  // 关卡下拉（原顶栏 DEBUG 列表迁入）：选择即跳关，面板收起
  if (opts?.levels?.length && opts.onLevelSelect) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
    const name = document.createElement('span');
    name.textContent = 'LEVEL';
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
    },
  };
}
