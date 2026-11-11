/**
 * 横屏守卫：竖屏时盖旋转引导层（游戏是横屏构图，竖屏看不全——2026-11-11 真机反馈）。
 * Android/触屏设备首次触摸再尝试 fullscreen + orientation.lock('landscape') 真
 * 强制（lock 仅全屏态生效，iOS Safari 不支持 lock → 靠引导层兜底），失败静默。
 */

export function mountOrientationGuard(host: HTMLElement): void {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;inset:0;z-index:60;display:none;flex-direction:column;align-items:center;justify-content:center;gap:18px;' +
    'background:#fff;color:#111;user-select:none;-webkit-user-select:none;touch-action:none;';
  const icon = document.createElement('div');
  icon.textContent = '⟳';
  icon.style.cssText = 'font-size:64px;line-height:1;animation:dd-spin 2.2s ease-in-out infinite;';
  const style = document.createElement('style');
  style.textContent = '@keyframes dd-spin{0%,100%{transform:rotate(0)}50%{transform:rotate(90deg)}}';
  const label = document.createElement('div');
  label.textContent = 'ROTATE YOUR DEVICE';
  label.style.cssText =
    "font:800 20px/1 ui-monospace, Menlo, monospace;letter-spacing:4px;";
  el.append(style, icon, label);
  host.appendChild(el);

  const mq = matchMedia('(orientation: portrait)');
  const paint = () => { el.style.display = mq.matches ? 'flex' : 'none'; };
  mq.addEventListener('change', paint);
  paint();

  // Android 真强制：手势内全屏 + 锁横屏（iOS 无 lock API、桌面锁必拒 → 静默降级引导层）
  const tryLock = () => {
    if (!mq.matches || navigator.maxTouchPoints < 1) return;
    const lock = (
      screen.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined
    )?.lock;
    if (!lock) return;
    document.documentElement.requestFullscreen?.().then(() => lock('landscape')).catch(() => {});
  };
  document.addEventListener('pointerdown', tryLock, { capture: true, once: true });
}
