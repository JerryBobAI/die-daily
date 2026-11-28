/**
 * 游戏主状态机：playing → dying(ragdoll 抓帧后定格大图，确认键重开) → playing；
 * playing → cleared(定格庆祝) → summary(DOM 大图卡，确认键进下一关/重开全部)。
 * 固定步长 1/60 accumulator + requestAnimationFrame 渲染（REQUEST）。
 */
import { Application, Container, Text } from 'pixi.js';
import { artifactDirState, artifactName, onArtifactRoute, prepareArtifactTarget, saveArtifact } from './savefile';
import { LEVELS } from './levels';
import { PlayWorld } from './world';
import { Scene } from './draw';
import { Effects } from './effects';
import { UI } from './ui';
import { Input } from './input';
import { GameAudio } from './audio';
import { mountSettings } from './settings';
import { recordClear, recordAttempt, recordDeath, recordClearTypes, type LevelRecord } from './progress';
import { deathShots, clearShots } from './shots';
import { judgeClearTypes } from './cleardex';
import { mountOrientationGuard } from './orientation';
import { Recorder } from './recorder';
import { GifBuffer } from './gifbuffer';
import * as C from './constants';

type GameState = 'playing' | 'dying' | 'cleared' | 'summary';

const damp = (a: number, b: number, rate: number, dt: number) =>
  a + (b - a) * (1 - Math.exp(-rate * dt));

export class Game {
  app = new Application();
  scene = new Scene();
  fx!: Effects;
  ui = new UI();
  input!: Input;
  play!: PlayWorld;
  state: GameState = 'playing';
  levelIndex = 0;
  deaths = 0;
  levelTime = 0;
  timer = 0;
  riderGone = false;
  cam = { x: 0, y: 1 };
  lastDeath: { reason: string; point: { x: number; y: number } } | null = null;
  /** 惨死瞬间截图（dataURL）；W4 回放分享复用 */
  deathShot: string | null = null;
  /** 死亡瞬间车速 m/s（图鉴照片「最酷」封面排序代理，doDeath 时读真实撞击速度） */
  deathSpeed = 0;
  /** 通关图鉴（cleardex）：碰旗瞬间命中的惊险类型与车速（captureClearShot 落库用） */
  clearHitTypes: string[] = [];
  clearSpeed = 0;
  /** 通关瞬间截图（碰旗定格画面）：结算卡嵌这个而非死亡照——分享物是成功瞬间（2026-11-08 用户裁决） */
  clearShot: string | null = null;
  private deathShotAt = C.DEATH_SHOT_SPIKE;
  private deathCard: HTMLDivElement | null = null;
  private deathCardImg: HTMLImageElement | null = null;
  private deathHint: HTMLDivElement | null = null;
  private settingsUi: { setVisible(v: boolean): void } | null = null; // 定格卡打开时藏右上角齿轮（防与卡片线框重叠）
  private downloadTipShown = false; // itch iframe 无 web-share 的下载兜底提示,会话内只弹一次
  private clearCard: HTMLDivElement | null = null;
  private clearCardImg: HTMLImageElement | null = null;
  private clearNext: HTMLDivElement | null = null;
  /** 手动模式（?scene/--self-test 自测）：不写进度、不出成绩，防脚本跑数污染真人成绩单 */
  manual = false;
  // 触屏端提示文案去掉键盘键位（无键盘，讲了也白讲）：重开/继续入口由卡片按钮承担（2026-11-11 真机反馈）
  private static IS_TOUCH =
    matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  private static HINT_FULL = Game.IS_TOUCH
    ? 'TAP IMAGE TO SAVE'
    : 'SPACE/ESC TO RETRY · TAP IMAGE TO SAVE'; // RESTART 字样退役：按钮就在下方，提示不重复按钮信息（2026-11-28）
  private static HINT_CLEAR = Game.IS_TOUCH
    ? 'TAP IMAGE TO SAVE'
    : 'SPACE/ESC TO CONTINUE · TAP IMAGE TO SAVE';
  // 死因短词（LEVEL_SPEC P0-1 失败认知闭环）：章面用——死亡章斜盖在死亡照上（2026-11-12 用户裁决），
  // 短词才像章；长解释退役（章+副提示承担因果表达）
  private static DEATH_COPY: Record<string, string> = {
    spike: 'SPIKED',
    head: 'HEAD DRAG',
    flip: 'FLIPPED OUT',
    fall: 'FELL',
    stunt: "STUNT'D", // 彩蛋跳跃后摔死（doDeath 分流，2026-11-14：图鉴彩蛋类型）
  };
  // feather 风线性 SVG 图标：emoji（⬇）在 iOS 渲染成彩色表情按钮，与黑白 UI 不搭（2026-11-11 真机反馈）
  private static ICON_RESTART =
    '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>';
  private static ICON_DOWNLOAD =
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="3" x2="12" y2="15"/>';
  private static ICON_NEXT =
    '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>';
  // feather「twitter」线性鸟（与全站 feather 风图标同源）；语义=分享到 X
  private static ICON_SHARE_X =
    '<path d="M23 3a10.9 10.9 0 0 1-3.14 1.53 4.48 4.48 0 0 0-7.86 3v1A10.66 10.66 0 0 1 3 4s-4 9 5 13a11.64 11.64 0 0 1-7 2c9 5 20 0 20-11.5a4.5 4.5 0 0 0-.08-.83A7.72 7.72 0 0 0 23 3z"/>';

  /** 卡片按钮统一工厂：线性 SVG 图标 + 文本 span（反馈文案只更新 span，不动图标） */
  private static mkBtn(icon: string, label: string): HTMLDivElement {
    const b = document.createElement('div');
    b.style.cssText =
      "display:flex;align-items:center;gap:8px;font:700 13px/1 ui-monospace, Menlo, monospace;color:#fff;background:#111;padding:10px 18px;border:2px solid #111;border-radius:8px;letter-spacing:2px;cursor:pointer;user-select:none;";
    b.innerHTML =
      `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>` +
      `<span>${label}</span>`;
    return b;
  }

  private static setBtnText(b: HTMLDivElement, text: string): void {
    const span = b.querySelector('span');
    if (span) span.textContent = text;
  }
  /** 截图巡检用：冻结物理推进（画面保持当前状态） */
  freezePhysics = false;
  audio = new GameAudio();
  recorder = new Recorder(); // 一段录像=一次尝试：loadLevel 起录，死亡定格/通关结算停（2026-11-08 用户需求）
  gif = new GifBuffer(); // OVER 瞬间 1-2s GIF：滚动帧缓冲，死亡定格时编码（比录屏轻、传播力强）
  private lastDeathWord = 'WRECKED'; // 最近死因短词（DEATH_COPY 映射后，SHARE X 文案用）
  hint: Container | null = null;
  private hintFading = false;
  private hintMute: Text | null = null; // iOS 静音提示：微弱呼吸动画载体
  private hintT = 0;
  private acc = 0;
  private started = false;

  /** 自测/截图模式挂钩：读取内部状态而不触碰真实输入 */
  hooks: {
    onUpdate?: (dt: number) => void;
    onRender?: (frameIndex: number) => void;
    allowInput?: () => boolean;
  } = {};

  async init(host: HTMLElement, opts?: { manual?: boolean; debug?: boolean; initialLevel?: number }) {
    this.manual = opts?.manual ?? false;
    await this.app.init({
      resizeTo: window,
      background: C.COLOR_BG,
      antialias: true,
      preference: 'webgl',
      preserveDrawingBuffer: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    host.appendChild(this.app.canvas);
    this.fx = new Effects(this.scene.worldLayer);
    this.app.stage.addChild(this.scene.worldLayer, this.fx.fxLayer, this.fx.vignette, this.ui.root);

    this.input = new Input(this.app.canvas);
    this.input.onAnyPress = (code: string) => {
      this.restartRecWithAudio(this.audio.unlock());
      this.dismissHint();
      if (this.hooks.allowInput && !this.hooks.allowInput()) return;
      // 只有明确确认键（空格/ESC/回车）才重开或继续——方向键是操作键，点击不是确认（2026-11-08 用户裁决）
      const confirmed = code === 'Space' || code === 'Escape' || code === 'Enter';
      if (this.state === 'dying' && confirmed) this.resetLevel();
      else if (this.state === 'summary' && confirmed) this.proceed();
    };
    // 落盘兜底不可无声：权限没批/句柄丢失时明确告诉用户落到了浏览器下载目录（2026-11-08 L1 mp4 无声落错教训）。
    // 目录机制不支持的设备（iOS Safari 等）下载是唯一路径，每次都弹红条是误导——只在「支持但没授权」时提醒
    onArtifactRoute((r) => {
      if (r === 'download' && artifactDirState() === 'none') {
        this.toast('PERMIT DENIED - SAVED TO BROWSER DOWNLOADS (RE-GRANT VIA GEAR > SAVE FOLDER)');
      }
      // itch 的 iframe 无 allow="web-share"(平台限制,社区请求中)→ navigator.share 必拒,
      // 触屏保存走下载兜底落「文件」App——无声会让玩家找不到产物,会话内明示一次
      else if (r === 'download' && artifactDirState() === 'unsupported' && navigator.maxTouchPoints > 0 && !this.downloadTipShown) {
        this.downloadTipShown = true;
        this.toast('SAVED TO DOWNLOADS - SHARE TO PHOTOS FROM FILES APP');
      }
    });
    this.loadLevel(opts?.initialLevel ?? 0); // P2-9 每日模式：入口由 main 按日期算 initialLevel（缺省 L1）
    this.layout();
    this.showHint();
    // 右上角设置面板：音频三开关 + 关卡下拉（原顶栏 DEBUG 列表迁入，2026-11-08 用户裁决）
    // 横屏守卫：竖屏盖旋转引导层 + Android 全屏锁横屏（2026-11-11 真机：竖屏看不全）
    mountOrientationGuard(host);
    // 切后台/锁屏回来系统挂起 AudioContext：回前台手势外也补 resume（unlock 内 ready-but-suspended 分支）
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.audio.unlock();
    });
    this.settingsUi = mountSettings(host, this.audio, {
      // P1-6 原设计选关只进 ?debug=1；2026-11-13 用户裁决：测试期常显全部关卡，
      // 便于逐关感受/验证合理性——发布前（ship-html-game）须收窄回 debug-only 或进度解锁
      levels: LEVELS.map((l) => l.name),
      onLevelSelect: (i) => {
        this.audio.unlock();
        this.loadLevel(i);
        this.deaths = 0;
        this.deathShot = null;
      },
      getLevel: () => this.levelIndex,
      onShakeToggle: (v) => {
        this.shakeEnabled = v;
        if (!v) this.trauma = 0;
      },
      // 清档=全新档回第 1 关：默认启动是今日关（main.ts P2-9），刷新不等于从头
      onResetProgress: () => {
        this.audio.unlock();
        this.restartAll(); // loadLevel(0) + deaths=0 + deathShot=null
      },
    });
    if (opts?.manual) {
      // 自测模式：物理由脚本手动推进
      this.started = true;
    } else {
      this.app.ticker.add((t) => this.frame(t.deltaMS / 1000));
      this.started = true;
    }
    this.app.renderer.on('resize', () => this.layout());
  }

  /** 自测：手动推进一个固定物理步 */
  advance(dt: number) {
    this.update(dt);
  }

  /** 顶部提示条（落盘兜底等需要立刻看见的事件）：黑白条样式，2.6s 自动消失 */
  private toast(msg: string) {
    const el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText =
      'position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:30;' +
      "font:700 13px/1 ui-monospace, Menlo, monospace;color:#fff;background:#b3261e;padding:9px 16px;" +
      'border-radius:8px;letter-spacing:1px;box-shadow:0 6px 18px rgba(0,0,0,.3);transition:opacity .3s;';
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; }, 2300);
    setTimeout(() => el.remove(), 2700);
  }

  /** 自测：手动渲染一帧 */
  renderOnce(dt: number) {
    this.applyCamera();
    this.scene.drawSeesaws(this.play);
    this.scene.drawBike(this.play, this.riderGone, dt);
    this.scene.drawRagdoll(this.play);
    this.fx.tick(dt, this.W, this.H);
  }

  private layout() {
    this.ui.layout(this.W, this.H);
    if (this.hint) this.hint.position.set(this.W / 2, this.H * 0.24);
  }

  /** 开局引导：仅第 1 关、每次会话一次，首次按键后淡出 */
  private showHint() {
    if (this.hint) return; // 会话内只建一次
    const box = new Container();
    const main = new Text({
      text: '← BRAKE　→ GAS', // 左文右序对齐触控布局:左手半屏=刹车、右手半屏=油门(2026-11-12 用户反馈)
      style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 26, fontWeight: 'bold', fill: 0x111111, letterSpacing: 3 },
    });
    main.anchor.set(0.5, 0);
    // JUMP 彩蛋教学独立粗字行：13px 灰副行没人读，同按 ←→ 输入违反直觉（100ms
    // 同步窗）不教无人发现；字号 18 介于主行/副行之间——够显眼不抢 BRAKE/GAS 的戏
    const mid = new Text({
      text: '←→ TOGETHER = JUMP',
      style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 18, fontWeight: 'bold', fill: 0x111111, letterSpacing: 3 },
    });
    mid.anchor.set(0.5, 0);
    mid.y = 42;
    const sub = new Text({
      // RETRY 段退役：死亡卡 hint 行已教重开，此处重复（2026-11-28）
      text: 'FLIP = DEATH · REACH THE GREEN FLAG',
      style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, fill: 0x8a8a8a, letterSpacing: 2 },
    });
    sub.anchor.set(0.5, 0);
    sub.y = 72;
    box.addChild(main, mid, sub);
    // 音频解锁提示（2026-11-13 用户裁决）：浏览器 autoplay 策略下首次交互前无声，
    // 桌面端尤其容易「以为坏了」——一行讲清；iOS 再补静音拨片行
    const wake = new Text({
      text: Game.IS_TOUCH ? 'SOUND ON AFTER FIRST TAP' : 'SOUND ON AFTER FIRST KEY / CLICK',
      style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11, fill: 0x8a6d1f, letterSpacing: 1 },
    });
    wake.anchor.set(0.5, 0);
    wake.y = 94;
    box.addChild(wake);
    // iOS 静音拨片提示（2026-11-13 用户裁决从设置面板挪来：面板里没人看得见，开场
    // 备注一次到位）——iPhone 侧边静音开启时 Web Audio 扬声器无声（录屏音轨不受影响），
    // 系统层行为无法绕过，只能告诉用户（2026-11-11 真机实锤）
    if (/iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) {
      const mute = new Text({
        text: 'NO SOUND? FLIP THE MUTE SWITCH',
        style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11, fill: 0x8a6d1f, letterSpacing: 1 },
      });
      mute.anchor.set(0.5, 0);
      mute.y = 114;
      box.addChild(mute);
      this.hintMute = mute;
    }
    box.position.set(this.W / 2, this.H * 0.24);
    this.app.stage.addChild(box);
    this.hint = box;
  }

  private dismissHint() {
    this.hintFading = true;
  }

  get W() {
    return this.app.renderer.screen.width;
  }
  get H() {
    return this.app.renderer.screen.height;
  }
  get ppm() {
    return this.H / C.VIEW_HEIGHT_M;
  }

  get allClear(): boolean {
    return this.levelIndex === LEVELS.length - 1;
  }

  /** 首次音频解锁后重起录像补音轨：MediaRecorder 不支持中途加轨（起录在 init 时、解锁在首按键后），
   *  丢掉的只是按键前的静止画面段；仅 playing 态有「正在录的无声段」可换 */
  private restartRecWithAudio(freshUnlock: boolean) {
    if (freshUnlock && this.state === 'playing') {
      this.recorder.start(this.app.canvas as HTMLCanvasElement, this.audio.captureTrack());
    }
  }

  loadLevel(i: number) {
    this.levelIndex = i;
    this.input?.releaseAll(); // 新一局=新操作会话：死亡/通关瞬间按住的旧触摸不继承（幽灵刹车）
    recordAttempt(i, this.manual); // P1-5 埋点：尝试次数（含死亡重开）
    this.gif.stop(); // 帧缓冲随新尝试重置
    this.recorder.stop(); // 上一段（中途重开等）先收尾
    this.recorder.start(this.app.canvas as HTMLCanvasElement, this.audio.captureTrack()); // 新尝试起录（音频已解锁时带声音）
    this.gif.start(this.app.canvas as HTMLCanvasElement); // OVER 瞬间 GIF 的滚动帧缓冲
    this.play = new PlayWorld(LEVELS[i]);
    this.scene.buildLevel(LEVELS[i]);
    this.fx.reset();
    this.trauma = 0; // 震动残势不跨重开（定格期间已冻结，重开从静帧起步）
    this.riderGone = false;
    this.state = 'playing';
    this.timer = 0;
    this.levelTime = 0;
    // deathShot 不在这里清：同关重开要保留死亡照（死亡卡用）；换关时机（nextLevel/restartAll/LEVEL 下拉选关）各自清
    this.clearShot = null; // 通关照按尝试重置：新尝试的结算卡不嵌上一次的碰旗画面
    this.freezePhysics = false; // 从死亡定格恢复
    // 重开即收起死亡定格大图（死亡照只归死亡卡）
    if (this.deathCard) {
      this.deathCard.style.opacity = '0';
      this.deathCard.style.pointerEvents = 'none';
    }
    // 收起通关大图卡
    if (this.clearCard) {
      this.clearCard.style.opacity = '0';
      this.clearCard.style.pointerEvents = 'none';
    }
    this.ui.root.visible = true; // 卡片收起恢复顶栏（卡片打开时隐藏防重叠）
    this.settingsUi?.setVisible(true); // 恢复齿轮
    // 相机直接对准出生点（无 lerp 起步漂移）
    const s = this.play.snapshot();
    this.cam.x = s.x;
    this.cam.y = s.y + 1.1;
  }

  resetLevel() {
    this.loadLevel(this.levelIndex);
  }

  nextLevel() {
    this.loadLevel(Math.min(this.levelIndex + 1, LEVELS.length - 1));
    this.deaths = 0; // DEATHS 为本关计数（REQUEST）
    this.deathShot = null; // 跨关清残留：上一关的死亡照不带到下一关结算卡
  }

  restartAll() {
    this.loadLevel(0);
    this.deaths = 0;
    this.deathShot = null;
  }

  proceed() {
    if (this.allClear) this.restartAll();
    else this.nextLevel();
  }

  // ---- 固定步长 update ------------------------------------------------------

  private update(dt: number) {
    if (this.freezePhysics) return;
    this.hooks.onUpdate?.(dt);
    switch (this.state) {
      case 'playing': {
        this.levelTime += dt;
        this.play.drive(this.input.throttleLeft, this.input.throttleRight, this.input.hopIntent);
        this.play.step(dt);
        this.audio.setEngine(this.play.bike.rearWheel.getAngularVelocity(), this.input.throttleRight);
        const land = this.play.consumeLanding();
        if (land) {
          this.fx.dust(land.x, land.y);
          // 重落地按冲击速度分级注入 trauma（3.5 下限档 → 10 满档，线性）
          const k = Math.min(1, -land.vy / C.SHAKE_LAND_VY_MAX);
          this.addTrauma(C.SHAKE_LAND_MIN + (C.SHAKE_LAND_MAX - C.SHAKE_LAND_MIN) * k);
        }
        const skid = this.play.consumeSkid();
        if (skid) this.fx.skid(skid.x, skid.y);
        const scrape = this.play.consumeScrape();
        if (scrape) this.fx.scrapeSparks(scrape.x, scrape.y, scrape.dir);
        const flip = this.play.consumeFlip();
        if (flip) {
          const sx = this.W / 2 + (flip.x - this.cam.x) * this.ppm;
          const sy = this.H / 2 - (flip.y - this.cam.y) * this.ppm;
          this.fx.flipText(sx, sy, flip.turns);
        }
        const stunt = this.play.consumeStunt(); // 彩蛋动作浮字（HOP!/TUCK!，与 FLIP! 同款）
        if (stunt) {
          const sx = this.W / 2 + (stunt.x - this.cam.x) * this.ppm;
          const sy = this.H / 2 - (stunt.y - this.cam.y) * this.ppm;
          this.fx.stuntText(sx, sy, stunt.kind);
        }
        this.play.updateHeadDrag(dt); // 头拖行计时：置 pendingHead 供 consumeDeath 消费（先于 consumeDeath）
        let death = this.play.consumeDeath();
        if (!death && this.play.updateFlipTimer(dt)) {
          const p = this.play.bike.chassis.getPosition();
          death = { reason: 'flip', point: { x: p.x, y: p.y } as never };
        }
        if (death) this.doDeath(death);
        else if (this.play.consumeClear()) {
          this.state = 'cleared';
          this.timer = 0;
          // 通关图鉴（cleardex）：碰旗瞬间车体姿态判定惊险类型（此刻物理未冻结，读即真实姿态；
          // 相对旗点高度——旗在坡上时 height 依然正确）
          const cs = this.play.snapshot();
          const normA = Math.atan2(Math.sin(cs.angle), Math.cos(cs.angle));
          this.clearSpeed = Math.hypot(cs.vx, cs.vy);
          this.clearHitTypes = judgeClearTypes({
            air: !this.play.grounded,
            height: cs.y - LEVELS[this.levelIndex].flag.y,
            angle: (normA * 180) / Math.PI,
            speed: this.clearSpeed,
            // 彩蛋历程量（2026-11-14）：用过同按跳跃=HOP FINISH 判据；累计转体整圈（planck
            // getAngle 不 wrap 即本次尝试累计转角，PlayWorld 重建归零）=FULL SPIN 判据
            hopped: this.play.usedHop,
            spinTurns: Math.floor(Math.abs(this.play.bike.chassis.getAngle()) / (Math.PI * 2)),
          });
          recordClearTypes(this.levelIndex, this.clearHitTypes, this.manual);
          this.audio.engineOff(); // 通关熄火：引擎常驻链没人推会停在最后音量呜呜不停（2026-11-08 用户反馈）
          this.audio.clearJingle();
          // 进度结算（LEVEL_SPEC P0-2）：三目标各按各自口径落档，manual 模式内部跳过
          recordClear(
            this.levelIndex,
            this.deaths,
            this.levelTime,
            LEVELS[this.levelIndex].parTime,
            this.manual,
          );
          // 通关庆祝录进画面：彩带从旗位置爆开 + CLEAR! 大字（SAVE VIDEO 结尾要有通关定格，2026-11-08 用户反馈）
          const f = LEVELS[this.levelIndex].flag;
          const fx = this.W / 2 + (f.x - this.cam.x) * this.ppm;
          const fy = this.H / 2 - (f.y + 0.6 - this.cam.y) * this.ppm;
          this.fx.clearBurst(fx, fy, f.x, f.y + 0.6, this.W, this.H);
          // 三目标章画进画面（CLEAR 恒亮/ZERO/PAR）——分享图必须带章（DOM 卡截不到，2026-11-12 用户反馈）
          const par = LEVELS[this.levelIndex].parTime;
          this.fx.clearMedals(
            this.deaths === 0,
            par !== undefined && this.levelTime <= par,
            this.W,
            this.H,
          );
        }
        this.updateCamera(dt);
        break;
      }
      case 'dying': {
        this.timer += dt;
        this.play.step(dt); // 惨烈演出：ragdoll 继续翻滚到抓帧时刻
        // 相机冻结保持死亡瞬间构图；抓帧后整体定格，空格/点击才重开（2026-11-08 用户裁决：死亡即定格大图展示，无自动重生）
        // ragdoll 头砸地=当场毙命立即抓帧（2026-11-08 用户反馈：头着地还拖行好远才 OVER 物理不对）
        if (!this.deathShot && (this.timer >= this.deathShotAt || this.play.ragdollHeadImpact())) {
          this.captureDeathShot();
          this.freezePhysics = true;
        }
        break;
      }
      case 'cleared': {
        this.timer += dt; // 画面定格（物理不再推进）
        if (this.timer >= C.CLEAR_FREEZE) {
          this.state = 'summary';
          this.gif.stop(); // 通关不产 GIF，停帧缓冲省抓帧开销
          this.recorder.stop(); // 成功终点：定格庆祝（彩带+CLEAR 字）全程录完再收尾
          // 通关结算 = OVER 卡同构 DOM 大图卡（用户裁决：截图大小像 OVER、只换信息）；
          // Pixi 小卡（ui.showSummary）退役不再调用
          this.clearShot = this.captureClearShot();
          this.fx.hideClear(); // 庆祝画面已录完+照已抓，DOM 卡接管舞台
          this.showClearCard();
        }
        break;
      }
      case 'summary':
        break;
    }
  }

  private doDeath(d: { reason: string; point: { x: number; y: number } }) {
    // 彩蛋特技分流（2026-11-14 用户裁决图鉴彩蛋类型）：用过同按跳跃后摔死（flip/head
    // 姿态型死因）独立成册 STUNT'D——物理死因（spike 扎刺/fall 坠落）不动，刺就是刺；
    // 没跳过的普通翻车照旧归 flip/head，不偷老玩家已有计数口径
    if (this.play.usedHop && (d.reason === 'flip' || d.reason === 'head')) d.reason = 'stunt';
    this.deaths += 1;
    recordDeath(this.levelIndex, d.reason, this.manual); // P1-5 埋点：死因分布（退出原因分析）
    this.lastDeathWord = Game.DEATH_COPY[d.reason] ?? 'WRECKED'; // SHARE X 文案取映射后的章面词
    // 死亡车速留档（图鉴照片「最酷」封面排序代理，P2-10 照片化）：此刻物理未冻结，读即真实撞击速度
    const v = this.play.snapshot();
    this.deathSpeed = Math.hypot(v.vx, v.vy);
    this.play.spawnRagdoll();
    this.riderGone = true;
    this.fx.burst(d.point.x, d.point.y);
    this.fx.vigOn();
    this.addTrauma(C.SHAKE_DEATH);
    this.audio.engineOff();
    this.audio.crash();
    // 死因章斜盖死亡画面（红章=死亡语义，与爆闪/vignette 同色系）；seesaw 关副章点破「慢蹭=沉板」因果。
    // 进画面 → 分享照/录屏自带死因；DOM 死因行退役（手机上省一行给嵌图，2026-11-12 用户裁决）
    const L = LEVELS[this.levelIndex];
    // 假桥关按死点区分提示：桥区死（x<32）=过桥不够快；远坑死=悬崖前没松油
    const tip = L.seesaws?.length
      ? 'FULL THROTTLE'
      : L.fallBridge?.length
        ? d.point.x < 32 ? 'FULL THROTTLE' : 'LET GO BEFORE THE PIT'
        : null;
    this.fx.deathStamp(Game.DEATH_COPY[d.reason] ?? 'WRECKED', tip, this.W, this.H);
    this.state = 'dying';
    this.timer = 0;
    this.deathShot = null;
    // 抓帧时刻按死法定制：尖刺=爆闪正盛；头拖行=短档（头已着地，体感收紧到 ~0.6s）；
    // 人车分离=ragdoll 抛至最高点翻滚最扭曲；坠落=车出屏坑口残影；
    // stunt（flip/head 分流而来）沿用特技抛飞节奏——THE AIRTIME WAS GREAT 要拍到 airtime
    this.deathShotAt =
      d.reason === 'spike'
        ? C.DEATH_SHOT_SPIKE
        : d.reason === 'head'
          ? C.DEATH_SHOT_HEAD
          : d.reason === 'flip' || d.reason === 'stunt'
            ? C.DEATH_SHOT_FLIP
            : C.DEATH_SHOT_FALL;
    this.lastDeath = { reason: d.reason, point: d.point };
  }

  /** 死亡瞬间抓帧（preserveDrawingBuffer 已开）+ 居中大图定格展示 */
  private captureDeathShot() {
    this.recorder.stop(); // 失败终点：定格时收尾录屏（ragdoll 抛飞全程已录进去）
    this.gif.stop();
    void this.gif.finish(); // OVER 瞬间 GIF 异步编码（滚动缓冲已有死亡前 ~1.4s + 定格补帧）
    try {
      // 构图闸门：人车都要入画——先按包围盒摆相机并同步重绘，再读 canvas（读到的是旧帧）
      const zoom = this.frameBothInView();
      this.applyCamera(zoom);
      this.fx.rearmBurstForShot(); // 爆闪定格在正盛——抓帧时机(0.25-0.55s)常晚于爆闪寿命(0.45s)，照片里没爆炸不刺激（2026-11-08 用户反馈）
      this.fx.tick(0, this.W, this.H); // 定格状态重绘特效层（burstG）
      this.app.renderer.render(this.app.stage);
      this.applyCamera(); // 抓完恢复常规构图（dying 帧循环继续用）
      this.deathShot = (this.app.canvas as HTMLCanvasElement).toDataURL('image/png');
      // 图鉴照片落库（压缩异步 fire-and-forget；manual 脚本跑数不污染收藏）
      deathShots.save(this.deathShot, this.lastDeath?.reason ?? 'fall', this.deathSpeed, this.levelIndex, this.manual);
      this.ensureDeathCard();
      this.audio.shutter(); // 定格卡弹出=拍照瞬间（crash 已在死亡瞬间响过，先 OVER 后快门；与通关卡同口径，2026-11-12 用户反馈）
      this.deathCardImg!.src = this.deathShot;
      this.deathCard!.style.opacity = '1';
      this.deathCard!.style.pointerEvents = 'auto';
      // 死因已由 fx.deathStamp 盖进画面（doDeath）；此处只管操作提示
      this.deathHint!.textContent = Game.HINT_FULL;
      this.ui.root.visible = false; // 顶栏浮在半透明卡上与内容打架（与通关卡同口径）
      this.settingsUi?.setVisible(false); // 齿轮与卡片线框重叠（2026-11-11 用户反馈）
    } catch {
      this.deathShot = null; // 截图失败不阻塞重开
    }
  }

  /** 死亡截图构图：相机对准 ragdoll+车 的包围盒中心，分离距离超出视野时按需拉远。
   *  返回抓帧用 zoom（1=不需要拉远）。只影响抓帧那一帧，抓完 applyCamera() 恢复 */
  private frameBothInView(): number {
    const xs: number[] = [];
    const ys: number[] = [];
    const ch = this.play.bike.chassis.getPosition();
    xs.push(ch.x, ch.x);
    ys.push(ch.y, ch.y);
    for (const b of this.play.ragdollParts) {
      const p = b.getPosition();
      xs.push(p.x);
      ys.push(p.y);
    }
    this.cam.x = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.cam.y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    const viewW = this.W / this.ppm; // 可视宽度（米）
    const fill = Math.max(spanX / viewW, spanY / C.VIEW_HEIGHT_M);
    return fill > 0.85 ? 0.85 / fill : 1; // 留 15% 边距；没超视野不拉远
  }

  /** 通关照构图：相机对准 车+旗 包围盒中心，并按包围盒自适应拉近——
   *  横屏视野宽 ~16m 时车旗只占 12% 宽=「没居中放大」（2026-11-08 用户反馈）。
   *  目标群组占视野短边一半；高宽双约束取小，clamp [1, 2.5]。返回 zoom */
  private frameClearShot(): number {
    const ch = this.play.bike.chassis.getPosition();
    const f = LEVELS[this.levelIndex].flag;
    // 包围盒含车身整体（±0.85=车身半长+车头余量）与旗面宽度（±0.6）——只算中心点会把车身边缘挤出画
    const xs = [ch.x - 0.85, ch.x + 0.85, f.x - 0.6, f.x + 0.6];
    const ys = [ch.y - 0.6, ch.y + 0.6, f.y, f.y + 1]; // +1 把旗杆上半段算进竖向包围
    this.cam.x = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.cam.y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    const k = 0.55; // 群组目标占比（留边距）
    const zoomH = (C.VIEW_HEIGHT_M * k) / spanY;
    const zoomW = ((this.W / this.ppm) * k) / spanX; // 视野宽（米）下同样占比
    return Math.max(1, Math.min(2.5, zoomH, zoomW));
  }

  /** 通关照：构图重绘后全屏截取（OVER 卡同口径；DOM 大图卡展示，横幅裁剪已废——用户裁决「类似 OVER 那种截图大小」） */
  private captureClearShot(): string | null {
    try {
      const zoom = this.frameClearShot();
      this.applyCamera(zoom);
      this.app.renderer.render(this.app.stage);
      this.applyCamera();
      const shot = (this.app.canvas as HTMLCanvasElement).toDataURL('image/png');
      // 通关图鉴照片落库：命中几类进几册（判定可叠加；manual 脚本跑数不污染收藏）
      for (const t of this.clearHitTypes) {
        clearShots.save(shot, t, this.clearSpeed, this.levelIndex, this.manual);
      }
      return shot;
    } catch {
      return null;
    }
  }

  /** 定格卡照片贴图布局：wrap 提供可用区，JS 把 img 尺寸精确定到照片比例（=抓帧 canvas=窗口比例），
   *  零 contain 留白——白竖条三连反馈（2026-11-12/13）：纯白底生硬、透明融合真机仍有色差，
   *  只有黑框紧贴照片边缘才彻底无缝。resize 时重排（死亡卡开着旋转屏）。 */
  private mountCardPhoto(wrap: HTMLDivElement, img: HTMLImageElement): void {
    const fit = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      const r = wrap.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const w = Math.min(r.width, r.height * (img.naturalWidth / img.naturalHeight));
      img.style.width = `${Math.round(w)}px`;
      img.style.height = `${Math.round(w / (img.naturalWidth / img.naturalHeight))}px`;
    };
    img.addEventListener('load', fit); // 每次死亡/通关换新 dataURL 必触发
    window.addEventListener('resize', fit);
    if (img.complete) fit();
  }

  /** 桌面 SHARE X：静默带上 OVER/CLEAR GIF 下载 + 打开 X 发布窗。X intent 只能带文字+URL
   *  （带文件无 Web API），GIF 由玩家拖进发布框；移动端不显示此钮——SAVE 通道的 navigator.share
   *  系统面板可带 GIF 直达 X，才是移动最优路径（2026-11-28） */
  private openShareX(kind: 'OVER' | 'CLEAR'): void {
    const n = this.levelIndex + 1;
    const ds = `${this.deaths} ${this.deaths === 1 ? 'death' : 'deaths'}`;
    const text =
      kind === 'OVER'
        ? `${this.lastDeathWord} after ${ds} on level ${n} — can you do better? #DieDaily`
        : this.allClear
          ? `Cleared all ${LEVELS.length} levels of DieDaily. Can you? #DieDaily`
          : `Cleared level ${n} with ${ds}. Can you do better? #DieDaily`;
    const enc = encodeURIComponent;
    window.open(`https://x.com/intent/tweet?text=${enc(text)}&url=${enc(C.SHARE_URL)}`, '_blank', 'noopener');
    void prepareArtifactTarget().then(() => this.gif.save(artifactName(n, kind))); // GIF 就绪/编码中则静默补下载，'none' 无感
  }

  /** 通关大图卡（OVER 卡同构）：全屏通关照为主体 + DEATHS/TIME 信息 + SAVE VIDEO / NEXT LEVEL。
   *  与死亡卡分工：这里展示成功瞬间（2026-11-08 用户裁决「截图大小像 OVER、只换信息」） */
  private ensureClearCard() {
    if (this.clearCard) return;
    // 浮卡形态（2026-11-08 用户裁决：全屏铺图没仪式感，要像卡片浮起来）。
    // img 弹性填充（flex:1 + contain）同死亡卡：小屏 max-height 算法压图过小（2026-11-11 真机），
    // 图吃掉 title/hint/按钮之外的全部空间；抓帧图比例恒=屏比例，contain 框贴内容无白边。
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;inset:0;z-index:10;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:rgba(255,255,255,.55);pointer-events:auto;opacity:0;transition:opacity .25s;touch-action:none;' +
      'padding:14px 0 calc(env(safe-area-inset-bottom, 0px) + 10px);';
    // LEVEL CLEAR 标题退役：画面里已有 CLEAR 绿章斜盖（手机上两处重复，2026-11-12 用户反馈）
    // 照片贴图布局（mountCardPhoto）：wrap=可用区，img 尺寸 JS 精确对齐照片比例，零 contain 留白
    const wrap = document.createElement('div');
    wrap.style.cssText = 'flex:1 1 0;min-height:0;width:min(94vw,1280px);display:flex;align-items:center;justify-content:center;';
    const img = document.createElement('img');
    img.style.cssText =
      'max-width:100%;border:4px solid #111;border-radius:12px;box-shadow:0 10px 34px rgba(0,0,0,.25);cursor:pointer;display:block;';
    img.title = 'Click to save win PNG';
    this.mountCardPhoto(wrap, img);
    img.addEventListener('pointerdown', () => {
      if (!this.clearShot) return;
      void prepareArtifactTarget().then(() =>
        saveArtifact(artifactName(this.levelIndex + 1, 'CLEAR', 'png'), this.clearShot!));
    });
    // DEATHS/TIME 信息行已删：截图自带顶栏 + 背景画面也有，三处重复（2026-11-11 真机反馈）
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:12px;';
    const vbtn = Game.mkBtn(Game.ICON_DOWNLOAD, 'VIDEO');
    vbtn.addEventListener('pointerdown', () => {
      // 先在手势内敲定落点（授权气泡/选目录），blob 就绪的写入只查权限无需手势；
      // 权限气泡挂着时用户没点允许前不置反馈文案（防止假「✓ SAVED」）
      void prepareArtifactTarget().then(() => {
        const ok = this.recorder.requestSave(artifactName(this.levelIndex + 1, 'CLEAR'));
        Game.setBtnText(vbtn, ok ? '✓ SAVED' : 'NO RECORDING');
        setTimeout(() => { Game.setBtnText(vbtn, 'VIDEO'); }, 1100);
      });
    });
    const nbtn = Game.mkBtn(Game.ICON_NEXT, 'NEXT LEVEL');
    nbtn.addEventListener('pointerdown', () => this.proceed());
    // NEXT LEVEL 放左：与死亡卡 RESTART 位置一致（2026-11-13 用户裁决，续关主按钮同侧）
    btnRow.appendChild(nbtn);
    btnRow.appendChild(vbtn);
    {
      // 通关卡三钮一行移动端也放得下（紧凑后 ~250px < 375px 级屏），无需分组换行
      const mobile = !matchMedia('(pointer: fine)').matches;
      if (mobile) {
        btnRow.style.gap = '8px';
        for (const b of [nbtn, vbtn]) b.style.padding = '10px 10px';
      }
      const xbtn = Game.mkBtn(Game.ICON_SHARE_X, 'X');
      if (mobile) xbtn.style.padding = '10px 10px';
      xbtn.addEventListener('pointerdown', () => {
        this.openShareX('CLEAR');
        Game.setBtnText(xbtn, '✓ OPENED');
        setTimeout(() => { Game.setBtnText(xbtn, 'X'); }, 1100);
      });
      btnRow.appendChild(xbtn);
    }
    // 提示条与死亡卡同构（2026-11-11 真机反馈：通关卡没说 SPACE 继续，键盘玩家不知道能按键走）
    const hint = document.createElement('div');
    hint.textContent = Game.HINT_CLEAR;
    hint.style.cssText =
      "font:700 13px/1 ui-monospace, Menlo, monospace;color:#111;background:rgba(255,255,255,.95);padding:7px 12px;border:2px solid #111;border-radius:8px;letter-spacing:2px;";
    const bottom = document.createElement('div');
    bottom.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:12px;';
    bottom.appendChild(hint);
    bottom.appendChild(btnRow);
    wrap.appendChild(img);
    el.appendChild(wrap);
    el.appendChild(bottom);
    document.body.appendChild(el);
    this.clearCard = el;
    this.clearCardImg = img;
    this.clearNext = nbtn;
  }

  private showClearCard() {
    this.audio.shutter(); // 定格=拍照瞬间，快门音呼应（与死亡卡同口径，2026-11-12 用户反馈）
    this.ensureClearCard();
    if (this.clearShot) this.clearCardImg!.src = this.clearShot;
    Game.setBtnText(this.clearNext!, this.allClear ? 'RESTART ALL' : 'NEXT LEVEL');
    this.clearCard!.style.opacity = '1';
    this.clearCard!.style.pointerEvents = 'auto';
    this.ui.root.visible = false; // 顶栏与卡片标题重叠（2026-11-11 真机截图）；截图自带顶栏信息
    this.settingsUi?.setVisible(false); // 齿轮与卡片线框重叠（同死亡卡）
  }

  /** 死亡定格 overlay：浮卡形态（与通关卡同构，2026-11-08 用户裁决「要像卡片浮起来」）；重开只认键盘确认键（Space/ESC/Enter），点图保存 PNG、SAVE VIDEO 存录屏、点空白不重开 */
  private ensureDeathCard() {
    if (this.deathCard) return;
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;inset:0;z-index:10;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:rgba(255,255,255,.55);pointer-events:auto;opacity:0;transition:opacity .25s;touch-action:none;' +
      'padding:14px 0 calc(env(safe-area-inset-bottom, 0px) + 10px);';
    // 照片贴图布局（mountCardPhoto，与通关卡同构）：wrap=可用区，img 尺寸 JS 精确对齐照片
    // 比例，零 contain 留白；图吃掉 hint/按钮之外的全部空间，按钮天然贴底（2026-11-11 真机）
    const wrap = document.createElement('div');
    wrap.style.cssText = 'flex:1 1 0;min-height:0;width:min(94vw,1280px);display:flex;align-items:center;justify-content:center;';
    const img = document.createElement('img');
    img.style.cssText =
      'max-width:100%;border:4px solid #111;border-radius:12px;box-shadow:0 10px 34px rgba(0,0,0,.25);cursor:pointer;display:block;';
    img.title = 'Click to save crash PNG';
    this.mountCardPhoto(wrap, img);
    img.addEventListener('pointerdown', () => {
      void prepareArtifactTarget().then(() =>
        saveArtifact(artifactName(this.levelIndex + 1, 'OVER', 'png'), img.src));
    });
    const hint = document.createElement('div');
    hint.textContent = Game.HINT_FULL;
    hint.style.cssText =
      "font:700 13px/1 ui-monospace, Menlo, monospace;color:#111;background:rgba(255,255,255,.95);padding:7px 12px;border:2px solid #111;border-radius:8px;letter-spacing:2px;";
    // 死因行退役：死因由 fx.deathStamp 斜盖进照片（2026-11-12 用户裁决）——手机上省一行给嵌图
    // 按钮行：VIDEO（整段录屏）+ GIF（OVER 瞬间动图）+ X（分享）；短文案=手机一行四钮（2026-11-28）
    // 点太快 blob 未就绪走 requestSave 挂 pending 补下载——按钮任何时刻点都有效（2026-11-08「点保存没下载」根因）
    const desktop = matchMedia('(pointer: fine)').matches;
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;gap:12px;';
    const vbtn = Game.mkBtn(Game.ICON_DOWNLOAD, 'VIDEO');
    const flash = (b: HTMLDivElement, text: string) => {
      Game.setBtnText(b, text);
      setTimeout(() => {
        Game.setBtnText(b, b === gbtn ? 'GIF' : 'VIDEO');
      }, 1100);
    };
    vbtn.addEventListener('pointerdown', () => {
      // 先在手势内敲定落点（授权气泡/选目录）——补下载链路无手势
      void prepareArtifactTarget().then(() => {
        const ok = this.recorder.requestSave(artifactName(this.levelIndex + 1, 'OVER'));
        flash(vbtn, ok ? '✓ SAVED' : 'NO RECORDING');
      });
    });
    const gbtn = Game.mkBtn(Game.ICON_DOWNLOAD, 'GIF');
    gbtn.addEventListener('pointerdown', () => {
      void prepareArtifactTarget().then(() => {
        const r = this.gif.save(artifactName(this.levelIndex + 1, 'OVER'));
        flash(gbtn, r === 'none' ? 'NO GIF' : r === 'pending' ? '⏳ ENCODING' : '✓ SAVED');
      });
    });
    // RESTART 按钮：触屏玩家没有键盘确认键（死亡卡全屏 overlay 也挡住 canvas 的
    // pointer 确认路径）——没有它移动端第一次死亡就永久卡死（2026-11-09 审查 P0）
    const rbtn = Game.mkBtn(Game.ICON_RESTART, 'RESTART');
    rbtn.addEventListener('pointerdown', () => this.resetLevel());
    btnRow.appendChild(rbtn);
    // 移动端紧凑一档（gap/padding）——短文案下一行四钮 375px 级屏也放得下，无需换行分组
    if (!desktop) {
      btnRow.style.gap = '8px';
      for (const b of [rbtn, vbtn, gbtn]) b.style.padding = '10px 10px';
    }
    btnRow.appendChild(vbtn);
    btnRow.appendChild(gbtn);
    {
      const xbtn = Game.mkBtn(Game.ICON_SHARE_X, 'X');
      if (!desktop) xbtn.style.padding = '10px 10px';
      xbtn.addEventListener('pointerdown', () => {
        // 移动端 SAVE 通道的 navigator.share 系统面板可带 GIF 直达 X；intent 桌面补位
        this.openShareX('OVER');
        Game.setBtnText(xbtn, '✓ OPENED');
        setTimeout(() => { Game.setBtnText(xbtn, 'X'); }, 1100);
      });
      btnRow.appendChild(xbtn);
    }
    wrap.appendChild(img);
    el.appendChild(wrap);
    el.appendChild(hint);
    el.appendChild(btnRow);
    document.body.appendChild(el);
    this.deathCard = el;
    this.deathCardImg = img;
    this.deathHint = hint;
  }

  private updateCamera(dt: number) {
    const s = this.play.snapshot();
    const tx = s.x + s.vx * C.CAM_LOOKAHEAD;
    const ty = s.y + 1.1;
    this.cam.x = damp(this.cam.x, tx, C.CAM_LERP_X, dt);
    this.cam.y = damp(this.cam.y, ty, C.CAM_LERP_Y, dt);
  }

  // ---- 渲染 -----------------------------------------------------------------

  private applyCamera(zoom = 1) {
    const p = this.ppm * zoom;
    this.scene.worldLayer.scale.set(p, -p);
    this.scene.worldLayer.position.set(this.W / 2 - this.cam.x * p, this.H / 2 + this.cam.y * p);
  }

  // ---- 镜头震动（trauma²：强度取平方克制叠加；双 sin 叠加平滑噪声免新增依赖；
  //      只叠 worldLayer 平移——y 翻转 scale 下加 rotation 会 skew，且抓帧路径
  //      applyCamera(zoom) 每次重设 position，定格大图天然无震动残留） ----
  private trauma = 0;
  private shakeT = 0;
  private shakeEnabled = true;

  private addTrauma(amount: number) {
    if (!this.shakeEnabled) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** 每渲染帧调用：衰减 trauma 并把当前震动偏移叠到 worldLayer 与 vignette。
   *  必须在 fx.tick 之后调用（tick 每帧重置 vignette.x/y，先叠会被覆盖）；
   *  vignette 同步偏移消除「暗角静止+世界晃动」的相对错位穿帮（2026-11-11 用户截图反馈） */
  private applyShake(dt: number) {
    if (this.trauma <= 0 || dt === 0) return; // dt=0=定格（抓帧/死亡卡展示期）：不衰减不叠加
    this.shakeT += dt;
    this.trauma = Math.max(0, this.trauma - C.SHAKE_DECAY * dt);
    const s = this.trauma * this.trauma;
    const t = this.shakeT * C.SHAKE_FREQ;
    // 双 sin 叠加近似平滑噪声；x/y 相位错开互不整齐
    const nx = 0.6 * Math.sin(t * 2.1) + 0.4 * Math.sin(t * 3.7 + 1.3);
    const ny = 0.6 * Math.sin(t * 2.6 + 2.1) + 0.4 * Math.sin(t * 4.1 + 0.6);
    const o = C.SHAKE_MAX_OFFSET * this.ppm * s;
    this.scene.worldLayer.position.x += nx * o;
    this.scene.worldLayer.position.y += ny * o;
    this.fx.vignette.x += nx * o;
    this.fx.vignette.y += ny * o;
  }

  private frameCount = 0;

  private frame(dt: number) {
    if (!this.started) return;
    this.acc += Math.min(dt, 0.25);
    let guard = 0;
    while (this.acc >= C.PHYS_STEP && guard++ < 8) {
      this.update(C.PHYS_STEP);
      this.acc -= C.PHYS_STEP;
    }
    this.applyCamera();
    // iOS 静音提示微弱呼吸（2026-11-13 用户裁决）：alpha 0.4~1.0、周期约 3.1s——
    // 0.74~1.0 版实测不可见（11px 暗金小字上 ±13% 起伏肉眼无感），压暗到 0.4 才
    // 有「呼吸」感但仍克制不闪烁；淡出时与 box.alpha 相乘自然叠加
    this.hintT += dt;
    if (this.hintMute) {
      this.hintMute.alpha = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(this.hintT * 2.0));
    }
    if (this.hint && this.hintFading && this.hint.alpha > 0) {
      this.hint.alpha = Math.max(0, this.hint.alpha - dt * 1.4);
      if (this.hint.alpha === 0) {
        this.hint.destroy({ children: true });
        this.hint = null;
        this.hintMute = null;
      }
    }
    this.scene.drawSeesaws(this.play);
    this.scene.drawHiddenPlats(this.play);
    this.scene.drawFallBridge(this.play);
    this.scene.drawBike(this.play, this.riderGone, dt);
    this.scene.drawRagdoll(this.play);
    this.fx.tick(this.freezePhysics ? 0 : dt, this.W, this.H);
    this.applyShake(this.freezePhysics ? 0 : dt); // 定格冻结：抓帧帧与死亡卡展示期不晃
    this.ui.setTopbar(
      this.levelTime.toFixed(1),
      `LEVEL ${this.levelIndex + 1}/${LEVELS.length}`,
      `${this.deaths}`,
    );
    this.hooks.onRender?.(this.frameCount++);
  }
}

export type { Container };
