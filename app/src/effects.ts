/**
 * 死亡特效：红色多角星形爆闪（碰撞点扩散）+ 四边红色 vignette 径向渐变。
 * 特效包：落地尘土 / 刹车胎痕（持久）+ 胎烟 / 擦地火花 / 空翻成功文字。
 */
import { Container, Graphics, Texture, Sprite, Text } from 'pixi.js';
import * as C from './constants';

const BURST_T = 0.45; // ESTIMATED：爆闪扩散时长
const DUST_T = 0.55; // ESTIMATED：落地尘土飘散时长

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
}

interface FlipLabel {
  text: Text;
  t: number;
  x: number;
  y: number;
}

/** 通关彩带：绿色小方块从旗位置爆开、重力飘落（世界坐标） */
interface Confetti {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  t: number;
}

export class Effects {
  burstG = new Graphics();
  /** 刹车胎痕持久层（插在 terrain 之上、其余元素之下；重开才清） */
  skidG = new Graphics();
  /** 屏幕坐标层：FLIP! 文字（挂 stage，世界层 y 翻转会让文字镜像，不能进 worldLayer） */
  fxLayer = new Container();
  vignette: Sprite;
  private burstT = -1; // <0 表示未激活
  private burstPos = { x: 0, y: 0 };
  private dustT = -1;
  private dustPos = { x: 0, y: 0 };
  private lastSkid: { x: number; y: number } | null = null;
  private skidCount = 0;
  /** 胎痕段列表（老化淡出，超寿移除；tick 每帧重绘） */
  private skidSegs: { x1: number; y1: number; x2: number; y2: number; t: number }[] = [];
  private smoke: Particle[] = [];
  private sparks: Particle[] = [];
  private flips: FlipLabel[] = [];
  private confetti: Confetti[] = [];
  /** 印章节点（死因章+三目标章）：透明底描边式斜盖在照片上，像邮戳/验讫章 */
  private stampNodes: Container[] = [];
  /** vignette 目标透明度由 game 控制 */
  vigAlpha = 0;
  private vigTarget = 0;

  constructor(private worldLayer: Container) {
    this.worldLayer.addChild(this.burstG);
    // index 1 = terrain(0) 之后——胎痕在地上、车与尖刺之下
    this.worldLayer.addChildAt(this.skidG, 1);
    this.vignette = new Sprite(Effects.makeVignetteTexture());
    this.vignette.alpha = 0;
  }

  /** 离屏 canvas 画四边向心红色径向渐变（REQUEST：rgba(229,57,53,0.35)） */
  private static makeVignetteTexture(): Texture {
    const size = 512;
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const ctx = cv.getContext('2d')!;
    const rIn = size * 0.52;
    const rOut = size * 0.92;
    const grad = ctx.createRadialGradient(size / 2, size / 2, rIn, size / 2, size / 2, rOut);
    grad.addColorStop(0, 'rgba(229,57,53,0)');
    grad.addColorStop(1, 'rgba(229,57,53,0.35)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return Texture.from(cv);
  }

  burst(x: number, y: number) {
    this.burstT = 0;
    this.burstPos = { x, y };
  }

  /** 死亡照抓帧用：爆闪重新定格在「正盛」（星星全展开+浓度高）。
   *  真实爆闪 0.45s 就熄（BURST_T，熄后 burstT 被置 -1），而抓帧时机按死法定制
   *  （0.25-0.55s）常错过——OVER 截图没爆炸不刺激（2026-11-08 用户反馈）。
   *  burstPos 不随熄灭清除（doDeath 必调 burst），直接重置；定格后 tick(0) 每帧
   *  重画同状态，实时死亡定格画面也常驻爆炸，重开 reset 清 */
  rearmBurstForShot() {
    this.burstT = BURST_T * 0.3; // 0.3 进度：alpha 0.7 + 星形 R~1.0m，浓到有冲击力（0.45 时 alpha 只剩 0.55 偏淡）
  }

  /** 重落地尘土：灰线扇形外散 + 弧形尘浪 */
  dust(x: number, y: number) {
    this.dustT = 0;
    this.dustPos = { x, y };
  }

  /** 刹车胎痕：与上一接点连线存段（tick 里老化淡出重绘）；顺带限流冒胎烟 */
  skid(x: number, y: number) {
    const l = this.lastSkid;
    if (l && Math.hypot(x - l.x, y - l.y) < C.SKID_GAP) {
      this.skidSegs.push({ x1: l.x, y1: l.y, x2: x, y2: y, t: 0 });
    }
    this.lastSkid = { x, y };
    if (this.skidCount++ % 4 === 0 && this.smoke.length < 20) {
      this.smoke.push({ x: x + (Math.random() - 0.5) * 0.2, y: y + 0.05, vx: -0.6 - Math.random(), vy: 0.8 + Math.random() * 0.7, t: 0 });
    }
  }

  /** 车身擦地火花：从擦点向后上方溅射 */
  scrapeSparks(x: number, y: number, dir: number) {
    if (this.sparks.length > 26) return;
    for (let i = 0; i < 3; i++) {
      this.sparks.push({
        x,
        y,
        vx: -dir * (1.5 + Math.random() * 2.2),
        vy: 1.2 + Math.random() * 2,
        t: 0,
      });
    }
  }

  /** 浮字入列（FLIP!/HOP!/TUCK! 共用）：与存活浮字同列近距时向上错位一行——
   *  HOP!→TUCK!→FLIP! 连弹不重叠（各字上浮速度相同，入列错开后相对距离保持） */
  private pushLabel(t: Text, sx: number, sy: number) {
    let y = sy;
    for (const f of this.flips) {
      if (Math.abs(f.x - sx) < 70 && Math.abs(f.y - y) < 34) y = f.y - 34;
    }
    t.position.set(sx, y);
    this.fxLayer.addChild(t);
    this.flips.push({ text: t, t: 0, x: sx, y });
  }

  /** 空翻成功文字（世界坐标→屏幕坐标换算由 game 传入） */
  flipText(sx: number, sy: number, turns: number) {
    const t = new Text({
      text: turns >= 2 ? 'DOUBLE FLIP!' : 'FLIP!',
      style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 24, fontWeight: '900', fill: 0x111111, letterSpacing: 4 },
    });
    t.anchor.set(0.5, 0.5);
    this.pushLabel(t, sx, sy);
  }

  /** 彩蛋动作文字（HOP!/TUCK!，与 FLIP! 同款视觉与动画） */
  stuntText(sx: number, sy: number, kind: 'hop' | 'tuck') {
    const t = new Text({
      text: kind === 'hop' ? 'HOP!' : 'TUCK!',
      style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 24, fontWeight: '900', fill: 0x111111, letterSpacing: 4 },
    });
    t.anchor.set(0.5, 0.5);
    this.pushLabel(t, sx, sy);
  }

  vigOn() {
    this.vigTarget = 1;
    this.vigAlpha = 1; // REQUEST：死亡同帧出现 vignette
  }

  vigOff() {
    this.vigTarget = 0;
  }

  /** 通关庆祝：绿色彩带从旗位置爆开（CLEAR 语义由三目标章的 CLEAR 绿章独家承担——
   *  CLEAR! 大字与章重复，2026-11-12 用户裁决退役；录屏结尾定格=彩带+章，SAVE VIDEO 要含通关定格） */
  clearBurst(sx: number, sy: number, worldX: number, worldY: number, W: number, H: number) {
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.2 + Math.random() * 3.4;
      this.confetti.push({
        x: worldX,
        y: worldY + 0.3,
        vx: Math.cos(a) * sp,
        vy: Math.abs(Math.sin(a)) * sp * (0.5 + Math.random() * 0.8), // 偏向上抛
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 12,
        t: 0,
      });
    }
  }

  /** 弹结算卡时清庆祝残留（DOM 卡接管舞台；印章一并清） */
  hideClear() {
    this.confetti = [];
    this.clearStamps();
  }

  /** 清全部印章（通关/死亡共用一个池：重开 reset 与通关收场 hideClear 各自触发，幂等） */
  clearStamps() {
    for (const n of this.stampNodes) n.destroy({ children: true });
    this.stampNodes = [];
  }

  /** 印章基元：白底+粗外框+细内框（邮戳双线感）+粗字，整体斜盖。
   *  挂 fxLayer 屏幕层 → canvas 截图/录屏/GIF 全包含（DOM 卡截不到，2026-11-12 用户反馈）。
   *  白底必带：透明底时黑字叠黑旗杆/黑车身会融色「消失」（竖屏 ZERO 章叠旗杆实测）——
   *  白底=贴纸印章盖在照片上，章内旗杆等背景被盖住属预期（用户语义「章要在旗上」） */
  private stamp(text: string, cx: number, cy: number, rot: number, size: number, color: number) {
    const t = new Text({
      text,
      style: {
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: size,
        fontWeight: '900',
        letterSpacing: size * 0.16,
        fill: color,
      },
    });
    const w = t.width + size * 1.1;
    const h = size * 1.85;
    const g = new Graphics();
    g.roundRect(-w / 2, -h / 2, w, h, size * 0.28).fill({ color: 0xffffff });
    g.roundRect(-w / 2, -h / 2, w, h, size * 0.28).stroke({ width: Math.max(3, size * 0.13), color });
    g.roundRect(-w / 2 + size * 0.16, -h / 2 + size * 0.16, w - size * 0.32, h - size * 0.32, size * 0.16).stroke({
      width: 1.5,
      color,
      alpha: 0.65,
    });
    t.anchor.set(0.5, 0.5);
    const c = new Container();
    c.addChild(g, t);
    c.position.set(cx, cy);
    c.rotation = rot;
    this.fxLayer.addChild(c);
    this.stampNodes.push(c);
    return c;
  }

  /** 死因章：红章斜盖死亡照。死亡照与通关照同一构图（frameBothInView 包围盒居中）——
   *  章画 0.5W 中央线必压恒居中的人车（2026-11-12 用户截图实锤 SPIKED+FULL THROTTLE 盖住车手），
   *  同通关三章结论：恒空区只有左右缘 → 右缘竖排；seesaw 关附 FULL THROTTLE 副章点破因果。
   *  doDeath 时盖下，dying 全程可见（重开 reset 清），抓帧照自带 */
  deathStamp(main: string, tip: string | null, W: number, H: number) {
    const mainSt = this.stamp(main, W * 0.86, H * 0.26, -0.09, Math.min(46, (W * 0.3) / (main.length * 0.85)), C.COLOR_SPIKE);
    // 右缘锚定（比例 x 对长文案溢屏：FLIPPED OUT 实测贴边裁字）——按实际框宽校正，留 16px 吸收旋转角
    mainSt.x = W - 16 - mainSt.width / 2;
    if (tip) {
      const tipSt = this.stamp(tip, W * 0.89, H * 0.44, 0.06, 22, 0x222222);
      tipSt.x = W - 16 - tipSt.width / 2;
    }
  }

  /** 三目标章：CLEAR/ZERO/PAR 各自斜盖、右缘竖排错落（像三枚邮票贴在照片右缘）。
   *  CLEAR 恒亮绿章（通关色），ZERO/PAR 达成黑章、未达成灰章。
   *  位置推演（2026-11-12 用户横屏截图实锤顶部横排压 HUD 后重定）：抓帧构图=包围盒居中
   *  zoom≤2.5，极限下包围盒占 70%W×87%H——上下缘无余量、左右缘各余 ~15%W，恒空区只有
   *  左右缘；取右缘竖排，x 错落 0.86/0.90/0.87 + 异向旋转保邮票感。竖屏章右缘 707<720
   *  边内、车右缘 ~480 不撞；zoom 极限+包围盒满宽时轻擦旗杆 ≤50px（白底贴纸可接受） */
  clearMedals(zero: boolean, par: boolean, W: number, H: number) {
    this.stamp('CLEAR', W * 0.86, H * 0.26, -0.09, 36, C.COLOR_FLAG);
    this.stamp('ZERO', W * 0.9, H * 0.42, 0.06, 24, zero ? 0x111111 : 0x9e9e9e);
    this.stamp('PAR', W * 0.87, H * 0.58, -0.05, 24, par ? 0x111111 : 0x9e9e9e);
  }

  /** 每帧调用（渲染节拍） */
  tick(dt: number, W: number, H: number) {
    const g = this.burstG;
    g.clear();

    // 胎痕重绘：老化淡出（末 2s 渐隐），超寿移除
    const sg = this.skidG;
    sg.clear();
    for (let i = this.skidSegs.length - 1; i >= 0; i--) {
      const s = this.skidSegs[i];
      s.t += dt;
      if (s.t >= C.SKID_LIFE) {
        this.skidSegs.splice(i, 1);
        continue;
      }
      const fade = Math.min(1, (C.SKID_LIFE - s.t) / 2);
      sg.moveTo(s.x1, s.y1);
      sg.lineTo(s.x2, s.y2);
      sg.stroke({ width: C.SKID_WIDTH, color: C.SKID_COLOR, alpha: 0.5 * fade, cap: 'round' });
    }

    if (this.burstT >= 0) {
      this.burstT += dt;
      const t = Math.min(1, this.burstT / BURST_T);
      const ease = 1 - Math.pow(1 - t, 2.2);
      const R = 0.3 + ease * 1.3; // 世界坐标米
      const alpha = 1 - t;
      const { x, y } = this.burstPos;
      // 多角星形（10 角）
      const spikesN = 10;
      g.moveTo(0, 0);
      for (let i = 0; i < spikesN * 2; i++) {
        const a = (i * Math.PI) / spikesN + 0.2;
        const r = i % 2 === 0 ? R : R * 0.42;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fill({ color: C.COLOR_SPIKE, alpha });
      // 放射短线
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI * 2) / 12 + 0.35;
        const r1 = R * 1.15;
        const r2 = R * (1.45 + 0.35 * ease);
        g.moveTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
        g.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2);
      }
      g.stroke({ width: 0.05, color: C.COLOR_SPIKE, alpha: alpha * 0.9, cap: 'round' });
      if (t >= 1) this.burstT = -1;
    }

    // 落地尘土：灰（黑白世界里尘土=中灰），向外上飘散
    if (this.dustT >= 0) {
      this.dustT += dt;
      const t = Math.min(1, this.dustT / DUST_T);
      const ease = 1 - Math.pow(1 - t, 2);
      const alpha = (1 - t) * 0.8;
      const { x, y } = this.dustPos;
      for (let i = 0; i < 9; i++) {
        const a = (Math.PI * i) / 8 + Math.PI * 0.08; // 上半扇形
        const r1 = 0.25 + ease * 0.5;
        const r2 = r1 + 0.22 + ease * 0.35;
        g.moveTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1 * 0.55);
        g.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2 * 0.55);
      }
      g.stroke({ width: 0.055, color: 0x8a8a8a, alpha, cap: 'round' });
      // 地面尘浪弧
      const rw = 0.5 + ease * 1.1;
      g.arc(x, y, rw, Math.PI * 0.15, Math.PI * 0.85);
      g.stroke({ width: 0.07, color: 0xaaaaaa, alpha: alpha * 0.7, cap: 'round' });
      if (t >= 1) this.dustT = -1;
    }

    // 胎烟粒子：灰圆扩大上飘淡出
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const p = this.smoke[i];
      p.t += dt;
      if (p.t >= C.SMOKE_LIFE) {
        this.smoke.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.t / C.SMOKE_LIFE;
      g.circle(p.x, p.y, 0.08 + t * 0.22);
      g.fill({ color: 0x999999, alpha: (1 - t) * 0.45 });
    }

    // 火花粒子：亮白短线沿速度方向，重力下坠
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.t += dt;
      if (p.t >= C.SPARK_LIFE) {
        this.sparks.splice(i, 1);
        continue;
      }
      p.vy -= 9 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const fade = 1 - p.t / C.SPARK_LIFE;
      g.moveTo(p.x, p.y);
      g.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      g.stroke({ width: 0.04, color: 0xdddddd, alpha: fade, cap: 'round' });
    }

    // FLIP! 文字：弹入上飘淡出（屏幕坐标层）
    for (let i = this.flips.length - 1; i >= 0; i--) {
      const f = this.flips[i];
      f.t += dt;
      if (f.t >= C.FLIP_TEXT_T) {
        f.text.destroy();
        this.flips.splice(i, 1);
        continue;
      }
      const t = f.t / C.FLIP_TEXT_T;
      const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.55 : 1.15 - (t - 0.15) * 0.35;
      f.text.scale.set(pop);
      f.text.position.set(f.x, f.y - t * 46);
      f.text.alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    }

    // 通关彩带：方块爆开、重力飘落、旋转变扁（模拟翻面），寿终移除
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const p = this.confetti[i];
      p.t += dt;
      if (p.t >= C.CONFETTI_LIFE) {
        this.confetti.splice(i, 1);
        continue;
      }
      p.vy -= 9.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const fade = 1 - Math.max(0, (p.t - C.CONFETTI_LIFE * 0.6) / (C.CONFETTI_LIFE * 0.4));
      const sq = Math.abs(Math.cos(p.rot)) * 0.16 + 0.02; // 旋转时方块变窄=翻面感
      g.rect(p.x - sq / 2, p.y - 0.08, sq, 0.16);
      g.fill({ color: C.COLOR_FLAG, alpha: fade });
    }

    // vignette 全屏铺放 + 淡入淡出
    this.vigAlpha += (this.vigTarget - this.vigAlpha) * Math.min(1, dt * 9);
    this.vignette.alpha = this.vigAlpha;
    this.vignette.x = 0;
    this.vignette.y = 0;
    this.vignette.width = W;
    this.vignette.height = H;
  }

  reset() {
    this.burstT = -1;
    this.dustT = -1;
    this.burstG.clear();
    this.skidG.clear();
    this.skidSegs = [];
    this.lastSkid = null;
    this.smoke = [];
    this.sparks = [];
    for (const f of this.flips) f.text.destroy();
    this.flips = [];
    this.hideClear();
    this.vigTarget = 0;
  }
}
