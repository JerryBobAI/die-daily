/**
 * 音频：引擎声实时合成（pitch 跟后轮转速联动）+ 死亡/通关音效 + chiptune BGM loop。
 * 全部走 Web Audio；unlock() 前一律 no-op（自测模式无交互不报错）。
 * 浏览器自动播放策略：首次按键/点击（Input.onAnyPress）时 unlock。
 */
// Vite 接管资源：普通 build 产物为 assets/bgm-*.mp3 URL；single build（--mode single）
// 走 assetsInlineLimit 全量内联成 data URI——fetch 两种形态都能吃，单 HTML 分享版靠这个
import bgmUrl from './assets/bgm.mp3';

export class GameAudio {
  private ctx: AudioContext | null = null;
  private ready = false;
  // 开关偏好（设置面板调；unlock 前也可改，unlock 后落到对应 gain）
  private bgmOn = true;
  private engineOn = true;
  private sfxOn = true;

  // 引擎链：saw 主音 + sub 半频方波 → 低通 → 增益
  private engOsc: OscillatorNode | null = null;
  private engSub: OscillatorNode | null = null;
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private master: GainNode | null = null;
  private tapDest: MediaStreamAudioDestinationNode | null = null;

  /** 首次用户交互调用：建 AudioContext、起 BGM loop 与引擎常驻振荡器。返回本次是否新建（已解锁时 no-op 返回 false） */
  unlock(): boolean {
    if (this.ready) {
      // 切后台/锁屏回来系统会挂起 ctx：手势内再 resume 即可，不重建（2026-11-11 真机）
      if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume();
      return false;
    }
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return false;
      const ctx = new Ctor();
      // iOS 唤醒：手势内播一帧静音 buffer 确保输出通道打开（部分 iOS 版本仅建链不出声）
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const wake = ctx.createBufferSource();
      wake.buffer = silent;
      wake.connect(ctx.destination);
      wake.start(0);
      this.ctx = ctx;

      // 引擎常驻链（gain 0 起步，setEngine 每帧推）
      this.engOsc = ctx.createOscillator();
      this.engOsc.type = 'sawtooth';
      this.engSub = ctx.createOscillator();
      this.engSub.type = 'square';
      this.engFilter = ctx.createBiquadFilter();
      this.engFilter.type = 'lowpass';
      this.engFilter.frequency.value = 700;
      this.engGain = ctx.createGain();
      this.engGain.gain.value = 0;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.4;
      // 主总线：三路（引擎/SFX/BGM）汇入 master → 扬声器；录屏 tap 并联 master（captureTrack）
      this.master = ctx.createGain();
      this.master.connect(ctx.destination);
      this.engOsc.connect(this.engFilter);
      this.engSub.connect(subGain).connect(this.engFilter);
      this.engFilter.connect(this.engGain).connect(this.master);
      this.engOsc.start();
      this.engSub.start();

      // SFX 总线
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.5;
      this.sfxBus.connect(this.master);

      // BGM loop（chiptune，音量压低不抢引擎）
      this.bgmGain = ctx.createGain();
      this.bgmGain.gain.value = 0.16;
      this.bgmGain.connect(this.master);
      fetch(bgmUrl)
        .then((r) => r.arrayBuffer())
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => {
          if (this.ctx !== ctx) return;
          const src = ctx.createBufferSource();
          src.buffer = decoded;
          src.loop = true;
          src.connect(this.bgmGain!);
          src.start();
        })
        .catch(() => {/* BGM 缺失不阻塞游戏 */});

      this.ready = true;
      this.bgmGain.gain.value = this.bgmOn ? 0.16 : 0; // unlock 前面板改过的偏好在此落地
      this.sfxBus.gain.value = this.sfxOn ? 0.5 : 0;
      void ctx.resume();
      return true;
    } catch {
      this.ready = false; // 无 WebAudio 环境静默降级
      return false;
    }
  }

  /** 每帧：后轮角速度（rad/s，满速约 -33）→ 引擎 pitch/gain */
  setEngine(angularVel: number, throttle: boolean) {
    if (!this.ready || !this.engOsc || !this.engSub || !this.engGain || !this.engFilter || !this.ctx) return;
    if (!this.engineOn) return; // 车声关：gain 已被 setEngineOn 熄火，别再推起
    const rpm = Math.min(1, Math.abs(angularVel) / 33);
    const rev = Math.max(rpm, throttle ? 0.3 : 0.12); // 空挡轰油最低转速
    const t = this.ctx.currentTime;
    const freq = 48 + rev * 135;
    this.engOsc.frequency.setTargetAtTime(freq, t, 0.08);
    this.engSub.frequency.setTargetAtTime(freq * 0.5, t, 0.08);
    this.engFilter.frequency.setTargetAtTime(500 + rev * 1000, t, 0.1);
    const vol = throttle ? 0.05 + rev * 0.13 : 0.035 + rev * 0.05;
    this.engGain.gain.setTargetAtTime(vol, t, 0.08);
  }

  /** 摔车瞬间引擎熄火 */
  engineOff() {
    if (!this.ready || !this.engGain || !this.ctx) return;
    this.engGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  /** 录屏音轨：主总线并联一路 MediaStream 目的地（音频未解锁返回 null=无声轨静默降级） */
  captureTrack(): MediaStreamTrack | null {
    if (!this.ready || !this.ctx || !this.master) return null;
    if (!this.tapDest) {
      this.tapDest = this.ctx.createMediaStreamDestination();
      this.master.connect(this.tapDest);
    }
    return this.tapDest.stream.getAudioTracks()[0] ?? null;
  }

  // ---- 设置面板开关（背景音/车声/音效） ------------------------------------

  setBgm(on: boolean) {
    this.bgmOn = on;
    if (this.ready && this.bgmGain) this.bgmGain.gain.value = on ? 0.16 : 0;
  }

  /** 车声开关：关=显式熄火（常驻链不推参数会停在最后音量）+ setEngine 早退；开=下一帧自动推回 */
  setEngineOn(on: boolean) {
    this.engineOn = on;
    if (!on && this.ready && this.engGain && this.ctx) {
      this.engGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    }
  }

  setSfx(on: boolean) {
    this.sfxOn = on;
    if (this.ready && this.sfxBus) this.sfxBus.gain.value = on ? 0.5 : 0;
  }

  /** 死亡：白噪声爆裂 + 低频闷响 */
  crash() {
    if (!this.ready || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // 噪声爆裂
    const len = Math.floor(ctx.sampleRate * 0.28);
    const noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const nf = ctx.createBiquadFilter();
    nf.type = 'lowpass';
    nf.frequency.setValueAtTime(2600, t);
    nf.frequency.exponentialRampToValueAtTime(320, t + 0.25);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.85, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(nf).connect(ng).connect(this.sfxBus);
    src.start(t);
    // 低频闷响
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(85, t);
    thump.frequency.exponentialRampToValueAtTime(38, t + 0.2);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.6, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    thump.connect(tg).connect(this.sfxBus);
    thump.start(t);
    thump.stop(t + 0.25);
  }

  /** 通关：三音上行（C5-E5-G5） */
  clearJingle() {
    if (!this.ready || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((f, i) => {
      const t = ctx.currentTime + i * 0.1;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g).connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  /** 通关定格卡弹出：相机快门「咔-嚓」（两段短噪声 click，呼应拍照定格；OVER 卡有 crash 音效同位对齐） */
  shutter() {
    if (!this.ready || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const click = (t: number, peak: number) => {
      const len = Math.floor(ctx.sampleRate * 0.03);
      const noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3200;
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
      src.connect(bp).connect(g).connect(this.sfxBus!);
      src.start(t);
    };
    const t = ctx.currentTime;
    click(t, 0.5); // 「咔」反光镜起
    click(t + 0.09, 0.7); // 「嚓」快门落（稍响）
  }
}
