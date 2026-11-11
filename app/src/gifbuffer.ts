/**
 * OVER 瞬间 GIF：录制期间滚动帧缓冲（每 100ms 缩小快照，保留最近 ~1.4s），
 * 死亡定格时补抓数帧静止画面后用 gifenc 前端编码——比整段录屏轻、传播力强
 * （2026-11-08 用户需求：比截图保存更好玩的是 OVER 瞬间 1-2s GIF）。
 */
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { saveArtifact } from './savefile';

const CAPTURE_MS = 100; // 帧间隔 → GIF 播放 delay 同值
const MAX_FRAMES = 14; // ~1.4s 滚动窗口
const SHORT_SIDE = 360; // 缩小快照短边（竖屏 360×640，文件 ~200-500KB）

export class GifBuffer {
  private frames: HTMLCanvasElement[] = [];
  private timer: number | null = null;
  private snap = document.createElement('canvas');
  /** stop() 触发异步编码，完成后 blob 落这里 */
  blob: Blob | null = null;
  private encoding = false;
  private pending: ((ok: boolean) => void) | null = null;

  get busy() {
    return this.encoding;
  }

  start(canvas: HTMLCanvasElement) {
    this.stop();
    this.blob = null;
    const ar = canvas.width / canvas.height;
    if (ar >= 1) {
      this.snap.height = SHORT_SIDE;
      this.snap.width = Math.round(SHORT_SIDE * ar);
    } else {
      this.snap.width = SHORT_SIDE;
      this.snap.height = Math.round(SHORT_SIDE / ar);
    }
    this.frames = [];
    this.timer = window.setInterval(() => {
      try {
        const ctx = this.snap.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(canvas, 0, 0, this.snap.width, this.snap.height);
        const f = document.createElement('canvas');
        f.width = this.snap.width;
        f.height = this.snap.height;
        f.getContext('2d')?.drawImage(this.snap, 0, 0);
        this.frames.push(f);
        if (this.frames.length > MAX_FRAMES) this.frames.shift();
      } catch {
        /* 画布不可抓帧时静默（跨域等），GIF 缺帧不致命 */
      }
    }, CAPTURE_MS);
  }

  stop() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 死亡定格收尾：补抓 delayMs 定格（帧缓冲快照是 static canvas，这里直接延长窗口再编码） */
  async finish(delayFrames = 4) {
    if (this.frames.length === 0 || this.encoding) return;
    this.encoding = true;
    this.blob = null;
    // 编码让出主线程：死亡定格卡要先渲染出来
    await new Promise((r) => setTimeout(r, 0));
    try {
      const w = this.snap.width;
      const h = this.snap.height;
      const gif = GIFEncoder();
      const ctx = this.frames[0].getContext('2d');
      if (!ctx) throw new Error('no 2d ctx');
      const hold = this.frames[this.frames.length - 1];
      const seq = [...this.frames, ...Array(delayFrames).fill(hold)];
      for (const f of seq) {
        const data = f.getContext('2d')!.getImageData(0, 0, w, h).data;
        const palette = quantize(data, 64);
        const index = applyPalette(data, palette);
        gif.writeFrame(index, w, h, { palette, delay: CAPTURE_MS });
      }
      gif.finish();
      this.blob = new Blob([gif.bytesView()], { type: 'image/gif' });
    } catch {
      this.blob = null;
    } finally {
      this.encoding = false;
      if (this.pending) {
        this.pending(this.blob !== null);
        this.pending = null;
      }
    }
  }

  private dl(blob: Blob, base: string) {
    void saveArtifact(`${base}.gif`, blob);
  }

  /**
   * 用户点 SAVE GIF：已编码立即下载返回 'saved'；编码中挂回调（完成后补下载）返回
   * 'pending'；无内容（未录制/编码失败）返回 'none'。
   */
  save(base: string): 'saved' | 'pending' | 'none' {
    if (this.blob) {
      this.dl(this.blob, base);
      return 'saved';
    }
    if (this.encoding) {
      this.pending = (ok) => {
        if (ok) this.dl(this.blob!, base);
      };
      return 'pending';
    }
    return 'none';
  }
}
