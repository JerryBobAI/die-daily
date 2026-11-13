/**
 * 输入：ArrowLeft/ArrowRight + 触摸屏幕左右半边。
 * 任意输入事件也用于「死亡立即重开 / 结算继续」的一次性回调。
 */
import * as C from './constants';

export class Input {
  left = false;
  right = false;
  /** 任意输入回调（带来源标识：'Space'/'Escape'/键码/'pointer'），用于音频解锁/引导淡出/确认重开 */
  onAnyPress: ((code: string) => void) | null = null;

  private pointers = new Map<number, 'left' | 'right'>();
  private el: HTMLElement;
  /** 各侧最近一次「从无到有」的按下时刻（键/触摸同源，2026-11-14）：
   *  HOP 同按判定用——行驶中补按另一键是常规减速操作，时序差大不算彩蛋跳跃 */
  leftDownAt = 0;
  rightDownAt = 0;

  constructor(el: HTMLElement) {
    this.el = el;
    window.addEventListener('keydown', this.handleKey);
    window.addEventListener('keyup', this.handleKey);
    // 失焦/切后台清按键：按住油门切窗时 keyup 会丢，回来车自己狂飙（2026-11-09 审查）
    window.addEventListener('blur', this.releaseAll);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
    el.addEventListener('pointerdown', this.handlePointer);
    el.addEventListener('pointermove', this.handlePointer);
    window.addEventListener('pointerup', this.handlePointer);
    window.addEventListener('pointercancel', this.handlePointer);
  }

  private handleKey = (e: KeyboardEvent) => {
    const down = e.type === 'keydown';
    if (e.repeat) return;
    if (down) this.fireAny(e.code);
    if (e.code === 'ArrowLeft') {
      if (down && !this.left) this.leftDownAt = performance.now();
      this.left = down;
      e.preventDefault();
    } else if (e.code === 'ArrowRight') {
      if (down && !this.right) this.rightDownAt = performance.now();
      this.right = down;
      e.preventDefault();
    }
  };

  /** 清全部输入（失焦/切后台/关卡切换调用）——公开：loadLevel 重开局时也清，
   *  死亡/通关瞬间按住的旧触摸不继承进新一局（两指收紧玩法下高频：左指残留
   *  =「幽灵刹车」自动倒车，2026-11-13 真机实锤） */
  releaseAll = () => {
    this.left = false;
    this.right = false;
    this.pointers.clear();
    this.recomputeTouch();
  };

  private sideOf(clientX: number): 'left' | 'right' {
    const w = this.el.clientWidth || window.innerWidth;
    return clientX < w / 2 ? 'left' : 'right';
  }

  private handlePointer = (e: PointerEvent) => {
    if (e.type === 'pointerdown') {
      e.preventDefault(); // 阻止 iOS 把长按油门识别为文本选择/放大镜手势（2026-11-11 真机）
      this.fireAny('pointer');
    }
    if (e.type === 'pointerdown' || e.type === 'pointermove') {
      if (e.type === 'pointermove' && !this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, this.sideOf(e.clientX));
    } else {
      this.pointers.delete(e.pointerId);
    }
    this.recomputeTouch();
  };

  private recomputeTouch() {
    let l = false;
    let r = false;
    for (const side of this.pointers.values()) {
      if (side === 'left') l = true;
      else r = true;
    }
    // 侧从无到有的边沿刷按下时刻（按住微滑 move 不刷——否则滑动会重置同步窗口）
    const now = performance.now();
    if (l && !this.touchLeft) this.leftDownAt = now;
    if (r && !this.touchRight) this.rightDownAt = now;
    this.touchLeft = l;
    this.touchRight = r;
  }

  touchLeft = false;
  touchRight = false;

  /** 合成输入（自测脚本用），绕过真实事件。 */
  synthetic = { left: false, right: false };

  get throttleLeft(): boolean {
    return this.left || this.touchLeft || this.synthetic.left;
  }
  get throttleRight(): boolean {
    return this.right || this.touchRight || this.synthetic.right;
  }

  /** HOP 彩蛋意图：两键同按且按下时差在同步窗口内（真「都没有按时同时按」）；
   *  synthetic 双按直通（自测脚本无真实事件时序） */
  get hopIntent(): boolean {
    if (this.synthetic.left && this.synthetic.right) return true;
    if (!(this.throttleLeft && this.throttleRight)) return false;
    return Math.abs(this.leftDownAt - this.rightDownAt) <= C.HOP_SYNC_MS;
  }

  private fireAny(code: string) {
    if (this.onAnyPress) this.onAnyPress(code);
  }
}
