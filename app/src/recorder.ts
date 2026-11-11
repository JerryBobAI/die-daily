/**
 * 录屏：canvas.captureStream + MediaRecorder，一段录像 = 一次闯关尝试
 * （loadLevel 起录，死亡定格/通关结算停）。产物用于分享成功/失败瞬间。
 * 编码格式按浏览器能力挑选（Chrome webm / Safari mp4），不支持时全部静默降级。
 */
import { saveArtifact } from './savefile';

export class Recorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mime: string | null = null;
  private ext = 'webm';
  private recRaf = 0;
  /** stop() 异步收尾：onstop 后 blob 才可用；save() 自带空值守卫 */
  blob: Blob | null = null;
  /** 用户点了保存但 blob 未就绪：onstop 后自动补下载（2026-11-08「点保存没下载」根因） */
  private pending: string | null = null;
  readonly supported =
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';

  /** 录制中（stop 异步收尾期也算，blob 随后就绪） */
  get recording() {
    return this.rec !== null;
  }

  private static pickMime(hasAudio: boolean): { mime: string | null; ext: string } {
    // mp4 优先（产物通用性最好，微信/手机直接播）。历史包袱：2026-11-08 用户实测
    // avc1（VideoToolbox 硬编）整段只有首帧（headless 软编复现不了），当天曾回退
    // webm；同日用户裁决「改回 mp4 优先再试一次」——若再现只有首帧再回退 webm。
    // Safari 无 webm 候选自然落 mp4。带音轨显式钉编解码器组合（isTypeSupported 逐个探）
    const candidates = [
      ...(hasAudio ? ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus'] : []),
      'video/mp4;codecs=avc1',
      'video/mp4',
      ...(hasAudio ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'] : []),
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    for (const m of candidates) {
      if (MediaRecorder.isTypeSupported(m)) return { mime: m, ext: m.includes('mp4') ? 'mp4' : 'webm' };
    }
    return { mime: null, ext: 'webm' };
  }

  /** audioTrack：游戏声音轨（audio.captureTrack()，未解锁为 null=无声视频）；封装失败回退无声 */
  start(canvas: HTMLCanvasElement, audioTrack?: MediaStreamTrack | null) {
    if (!this.supported) return;
    this.stop(); // 上一段未收尾先收（幂等：未录制时 no-op）
    this.blob = null;
    this.pending = null;
    try {
      const pick = Recorder.pickMime(!!audioTrack);
      this.mime = pick.mime;
      this.ext = pick.ext;
      // 降采样录制：长边压到 960（iPhone DPR=2 的全分辨率直出会让编码器爆帧——
      // 2026-11-11 真机：内容卡顿跳跃 + mp4 duration 元数据写坏显示 -1988h）。
      // 离屏小 canvas rAF 持续喂帧，captureStream 抓它而非主画布
      const scale = Math.min(1, 960 / Math.max(canvas.width, canvas.height));
      const rc = document.createElement('canvas');
      rc.width = Math.max(2, Math.round(canvas.width * scale));
      rc.height = Math.max(2, Math.round(canvas.height * scale));
      const rctx = rc.getContext('2d');
      const draw = () => {
        rctx?.drawImage(canvas, 0, 0, rc.width, rc.height);
        this.recRaf = requestAnimationFrame(draw);
      };
      draw();
      const make = (withAudio: boolean) => {
        const stream = rc.captureStream(30);
        if (withAudio && audioTrack) stream.addTrack(audioTrack);
        return new MediaRecorder(stream, this.mime ? { mimeType: this.mime } : undefined);
      };
      let r: MediaRecorder;
      try {
        r = make(true);
      } catch {
        r = make(false); // 容器+音轨组合不被支持时静默回退无声视频
      }
      this.rec = r;
      // chunks 按实例闭包隔离：stop→start 连发时旧实例的 onstop 异步晚到，
      // 不能读新实例的 chunks，也不能把新实例的 this.rec 清掉（竞态实测踩过）
      const chunks: Blob[] = (this.chunks = []);
      r.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      r.onstop = () => {
        this.blob = new Blob(chunks, { type: r.mimeType });
        if (this.rec === r) this.rec = null;
        if (this.pending) {
          this.save(this.pending);
          this.pending = null;
        }
      };
      // timeslice 周期 flush：容器元数据更健康（iOS mp4 时长修复尝试）+ 内存平滑
      r.start(250);
    } catch {
      this.rec = null; // 录屏失败不影响游玩
    }
  }

  stop() {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    cancelAnimationFrame(this.recRaf);
  }

  /**
   * 用户点了保存：blob 已就绪立即下载；未就绪（stop 异步收尾中）挂 pending，
   * onstop 后自动补下载——按钮什么时候点都有效。返回是否受理（false=根本没有录像）。
   */
  requestSave(base: string): boolean {
    if (this.blob) {
      this.save(base);
      return true;
    }
    if (this.rec !== null) {
      this.pending = base;
      return true;
    }
    return false;
  }

  /** 保存录像；blob 未就绪时 no-op（走 requestSave 才有补下载）。走 saveArtifact 统一落 die-daily */
  save(base: string) {
    if (!this.blob) return;
    void saveArtifact(`${base}.${this.ext}`, this.blob);
  }
}
