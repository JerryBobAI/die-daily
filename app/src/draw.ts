/**
 * 渲染层：Limbo 式黑色剪影 + Level Devil 极简可读性。
 * 世界层容器 y 翻转（物理 y 向上 → 屏幕 y 向下），子元素直接用世界坐标。
 * 画面仅黑白 + 红（尖刺/爆闪）+ 绿（终点旗）（REQUEST 严格视觉规格）。
 */
import { Container, Graphics } from 'pixi.js';
import * as planck from 'planck';
import { LevelDef, surfaceYAt } from './levels';
import { PlayWorld } from './world';
import * as C from './constants';

const { Vec2 } = planck;

/** 手动 32 段圆。Pixi 内建 circle 按局部米分段（r=0.23 → 仅 16 边），相机放大后成八边形 */
function disc(g: Graphics, x: number, y: number, r: number, color: number) {
  const N = 32;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    if (i === 0) g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
  g.fill({ color });
}

export class Scene {
  worldLayer = new Container();
  terrain = new Graphics();
  spikes = new Graphics();
  flag = new Graphics();
  bike = new Graphics(); // 摩托剪影（每帧重画）
  ragdoll = new Graphics(); // 死亡 ragdoll（每帧重画）
  seesawG = new Graphics(); // 跷跷板（动态刚体每帧重画，层序在车之下）
  hiddenG = new Graphics(); // 隐形平台显形（白描边线框）
  fallG = new Graphics(); // 塌落桥（动态刚体每帧重画+裂纹）
  burstLayer = new Container();

  constructor() {
    this.worldLayer.addChild(this.terrain, this.spikes, this.flag, this.seesawG, this.hiddenG, this.fallG, this.bike, this.ragdoll);
  }

  /** 每关重建静态元素 */
  buildLevel(def: LevelDef) {
    this.drawTerrain(def);
    this.drawSpikes(def);
    // 旗贴地（物理旗杆同口径）：flag.y 按段顶写，斜坡终点段（L7）杆底悬空
    const fy = surfaceYAt(def, def.flag.x);
    this.drawFlag(def.flag.x, fy > -1e8 ? fy : def.flag.y);
    this.bike.clear();
    this.ragdoll.clear();
  }

  /** 顶面折线合并连续段后整块填充（剪影色块、顶面平直） */
  private drawTerrain(def: LevelDef) {
    const g = this.terrain;
    g.clear();
    const isBridge = (seg: [number, number, number, number] | [number, number, number, number, 'bridge']) =>
      seg[4] === 'bridge';
    const normal = def.segments.filter((s) => !isBridge(s));
    const bottomAll = Math.min(...normal.map((s) => Math.min(s[1], s[3]))) - C.TERRAIN_DEPTH;

    // 合并 x 首尾相接的段
    type Poly = { pts: [number, number][] };
    const polys: Poly[] = [];
    for (const seg of normal) {
      const last = polys[polys.length - 1];
      const tail = last?.pts[last.pts.length - 1];
      if (tail && tail[0] === seg[0] && tail[1] === seg[1]) {
        last.pts.push([seg[2], seg[3]]);
      } else {
        polys.push({ pts: [[seg[0], seg[1]], [seg[2], seg[3]]] });
      }
    }
    for (const poly of polys) {
      g.moveTo(poly.pts[0][0], poly.pts[0][1]);
      for (let i = 1; i < poly.pts.length; i++) g.lineTo(poly.pts[i][0], poly.pts[i][1]);
      const bottom = Math.min(...poly.pts.map((p) => p[1])) - C.TERRAIN_DEPTH;
      g.lineTo(poly.pts[poly.pts.length - 1][0], bottom);
      g.lineTo(poly.pts[0][0], bottom);
      g.closePath();
    }
    g.fill({ color: C.COLOR_TERRAIN });

    // 窄桥薄板（L5）
    const bridgeSeg = def.segments.find(isBridge);
    if (bridgeSeg) {
      const [x1, y1, x2] = [bridgeSeg[0], bridgeSeg[1], bridgeSeg[2]];
      g.moveTo(x1, y1);
      g.lineTo(x2, y1);
      g.lineTo(x2, y1 - C.BRIDGE_THICKNESS);
      g.lineTo(x1, y1 - C.BRIDGE_THICKNESS);
      g.closePath();
      g.fill({ color: C.COLOR_TERRAIN });
    }

    // 挡墙
    if (def.walls) {
      for (const [x, yb, yt] of def.walls) {
        g.rect(x - 0.3, yb, 0.6, yt - yb);
        g.fill({ color: C.COLOR_TERRAIN });
      }
    }
  }

  private drawSpikes(def: LevelDef) {
    const g = this.spikes;
    g.clear();
    for (const [x1, x2, y] of def.spikes) {
      const w = x2 - x1;
      const n = Math.max(1, Math.round(w / C.SPIKE_W));
      const sw = w / n;
      for (let i = 0; i < n; i++) {
        const x = x1 + i * sw;
        g.moveTo(x, y);
        g.lineTo(x + sw / 2, y + C.SPIKE_H);
        g.lineTo(x + sw, y);
        g.closePath();
      }
    }
    g.fill({ color: C.COLOR_SPIKE });
  }

  private drawFlag(x: number, y: number) {
    const g = this.flag;
    g.clear();
    // 旗杆（黑）
    g.rect(x - 0.035, y, 0.07, C.FLAG_POLE_H);
    g.fill({ color: C.COLOR_INK });
    // 旗面绿白格（3×2），挂在杆上部右侧
    const fx = x + 0.035;
    const fy = y + C.FLAG_POLE_H - C.FLAG_H - 0.08;
    const cw = C.FLAG_W / 3;
    const ch = C.FLAG_H / 2;
    for (let r = 0; r < 2; r++) {
      for (let col = 0; col < 3; col++) {
        const color = (r + col) % 2 === 0 ? C.COLOR_FLAG : 0xffffff;
        g.rect(fx + col * cw, fy + r * ch, cw, ch);
        g.fill({ color });
      }
    }
    // 旗面黑描边（黑白格纹可读性）
    g.rect(fx, fy, C.FLAG_W, C.FLAG_H);
    g.stroke({ width: 0.03, color: C.COLOR_INK });
  }

  // ---- 每帧：跷跷板 + 隐形平台 + 塌落桥 + 摩托 --------------------------------

  /** 隐形平台显形：压过区段白描边淡出（ Celeste 式「压过显形」——隐形但可发现）。
   *  线框不用实心：虚的语义=「这不是真实地面」 */
  drawHiddenPlats(play: PlayWorld) {
    const g = this.hiddenG;
    g.clear();
    if (play.hiddenPlats.length === 0) return;
    const T = 0.15; // 半厚（BRIDGE_THICKNESS/2）
    for (const h of play.hiddenPlats) {
      if (h.revealT < 0) continue;
      const t = Math.min(1, h.revealT / C.HIDDEN_REVEAL_T);
      const alpha = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75; // 0.25s 淡入后淡出
      // 显形窗口：接触点 ±2.2m（板短则整段），随时间微扩
      const w = Math.min(h.x2 - h.x1, 2.2 + t * 0.8);
      const x1 = Math.max(h.x1, h.revealX - w);
      const x2 = Math.min(h.x2, h.revealX + w);
      g.moveTo(x1, h.y);
      g.lineTo(x2, h.y);
      g.lineTo(x2, h.y - T * 2);
      g.lineTo(x1, h.y - T * 2);
      g.closePath();
      // 墨色线框：板悬空区背景是白底，白描边=白底白线隐形（实测踩过）
      g.stroke({ width: 0.05, color: C.COLOR_INK, alpha });
    }
  }

  /** 塌落桥：N 段各按 body 位姿画板 + 每段裂纹白缝（静态期可见=「这桥要出事」的暗示） */
  drawFallBridge(play: PlayWorld) {
    const g = this.fallG;
    g.clear();
    if (play.def.fallBridge?.length !== 1) return;
    const fb = play.def.fallBridge[0];
    const half = ((fb.x2 - fb.x1 - 0.54) / C.FALL_BRIDGE_SEGS - 0.03) / 2; // 段半宽（有效跨度离岸 0.22+0.32、段间缝 0.03，与 world.buildFallBridge 对应）
    const T = 0.12; // FALL_BRIDGE_THICK/2
    for (const b of play.fallBridgePlanks) {
      const corners = [
        b.getWorldPoint(Vec2(-half, -T)),
        b.getWorldPoint(Vec2(half, -T)),
        b.getWorldPoint(Vec2(half, T)),
        b.getWorldPoint(Vec2(-half, T)),
      ];
      g.moveTo(corners[0].x, corners[0].y);
      for (let k = 1; k < 4; k++) g.lineTo(corners[k].x, corners[k].y);
      g.closePath();
      g.fill({ color: C.COLOR_INK });
      // 每段一条裂纹白缝（板局部坐标，随板位姿走；段间 0.03 实缝是主裂纹暗示）
      const a = b.getWorldPoint(Vec2(-half * 0.3, T));
      const c2 = b.getWorldPoint(Vec2(-half * 0.3 + 0.14, -T));
      g.moveTo(a.x, a.y);
      g.lineTo(c2.x, c2.y);
      g.stroke({ width: 0.04, color: 0xffffff, alpha: 0.85, cap: 'round' });
    }
  }

  // ---- 每帧：摩托 + 骑手 ---------------------------------------------

  /** 跷跷板：板条（动态刚体会转，每帧按 body 位姿重画）+ 枢轴支点三角。
   *  不画=隐形物理地面（L10「缺口怎么反弹」用户反馈根因） */
  drawSeesaws(play: PlayWorld) {
    const g = this.seesawG;
    g.clear();
    if (play.seesawPlanks.length === 0) return;
    const def = play.def;
    const HALF_T = 0.09; // 与 world.ts BoxShape 半厚一致
    for (let i = 0; i < play.seesawPlanks.length; i++) {
      const b = play.seesawPlanks[i];
      const half = def.seesaws![i].len / 2;
      // 板条四角（局部 → 世界）
      const corners = [
        b.getWorldPoint(Vec2(-half, -HALF_T)),
        b.getWorldPoint(Vec2(half, -HALF_T)),
        b.getWorldPoint(Vec2(half, HALF_T)),
        b.getWorldPoint(Vec2(-half, HALF_T)),
      ];
      g.moveTo(corners[0].x, corners[0].y);
      for (let k = 1; k < 4; k++) g.lineTo(corners[k].x, corners[k].y);
      g.closePath();
      g.fill({ color: C.COLOR_INK });
      // 枢轴支点：三角底座 + 轴心圆（黑板上加白缝才不糊——板黑、地形也黑）
      const p = def.seesaws![i];
      g.moveTo(p.x - 0.28, p.y - 0.22);
      g.lineTo(p.x + 0.28, p.y - 0.22);
      g.lineTo(p.x, p.y);
      g.closePath();
      g.fill({ color: C.COLOR_INK });
      g.circle(p.x, p.y, 0.07);
      g.fill({ color: 0xffffff });
      g.circle(p.x, p.y, 0.055);
      g.fill({ color: C.COLOR_INK });
    }
  }

  // ---- 每帧：摩托 + 骑手 ----------------------------------------------------

  /** 骑手惯性摆动状态（渲染层弹簧）：加速后仰/刹车前倾 */
  private riderLean = 0;
  private lastDrawVx = 0;

  drawBike(play: PlayWorld, riderGone: boolean, dt = 1 / 60) {
    const g = this.bike;
    g.clear();
    const { chassis, rearWheel, frontWheel } = play.bike;
    const P = (b: planck.Body, lx: number, ly: number) => b.getWorldPoint(Vec2(lx, ly));

    // 轮子：黑胎环 + 白内圈 + 黑轮毂 + 白辐条（旋转；圆全走 disc 32 段，与头同精度）
    for (const w of [rearWheel, frontWheel]) {
      const c = w.getPosition();
      const r = C.WHEEL_RADIUS;
      disc(g, c.x, c.y, r, C.COLOR_INK);
      disc(g, c.x, c.y, r - 0.085, 0xffffff);
      const ang = w.getAngle();
      const ir = r - 0.12;
      for (let i = 0; i < 3; i++) {
        const a = ang + (i * Math.PI * 2) / 3;
        g.moveTo(c.x, c.y);
        g.lineTo(c.x + Math.cos(a) * ir, c.y + Math.sin(a) * ir);
      }
      g.stroke({ width: 0.05, color: C.COLOR_INK, cap: 'round' });
      disc(g, c.x, c.y, 0.075, C.COLOR_INK);
    }

    // 前叉 / 后叉（车身到轮心的黑杆）
    const rearC = rearWheel.getPosition();
    const frontC = frontWheel.getPosition();
    const forkA = P(chassis, -0.37, 0.0);
    const forkB = P(chassis, 0.39, 0.085);
    g.moveTo(forkA.x, forkA.y);
    g.lineTo(rearC.x, rearC.y);
    g.moveTo(forkB.x, forkB.y);
    g.lineTo(frontC.x, frontC.y);
    g.stroke({ width: 0.07, color: C.COLOR_INK, cap: 'round' });

    // 车身剪影（局部点集 → 世界；×0.85 缩：车壳视觉缩小让骑手腿脚露出，物理碰撞盒不动手感零影响）
    const silhouette: [number, number][] = [
      [-0.578, -0.068],
      [-0.595, 0.0425],
      [-0.442, 0.085],
      [-0.255, 0.2295],
      [-0.017, 0.2125],
      [0.153, 0.2295],
      [0.306, 0.119],
      [0.442, 0.085],
      [0.4675, -0.0595],
      [0.289, -0.119],
      [-0.374, -0.119],
    ];
    const pts = silhouette.map(([lx, ly]) => P(chassis, lx, ly));
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) g.moveTo(pts[0].x, pts[0].y);
      else g.lineTo(pts[i].x, pts[i].y);
    }
    g.closePath();
    g.fill({ color: C.COLOR_INK });

    // 白色镂空细节：减震斜线 ×2 + 车身镂空块
    const d1a = P(chassis, -0.34, 0.1);
    const d1b = P(chassis, -0.49, -0.12);
    const d2a = P(chassis, 0.27, 0.085);
    const d2b = P(chassis, 0.44, -0.1);
    g.moveTo(d1a.x, d1a.y);
    g.lineTo(d1b.x, d1b.y);
    g.moveTo(d2a.x, d2a.y);
    g.lineTo(d2b.x, d2b.y);
    g.stroke({ width: 0.045, color: 0xffffff, cap: 'round' });
    const seatHole = P(chassis, -0.42, -0.02); // 壳体后部（原座位区会被骑手白 halo 切花，挪走）
    g.rect(seatHole.x - 0.085, seatHole.y - 0.026, 0.17, 0.05);
    g.fill({ color: 0xffffff });

    // 车把手：前叉顶伸出的把立柱+握把套（骑手臂钉在把端，不再搭到前轮上）
    const hb1 = P(chassis, 0.36, 0.09); // 把立底（前叉顶）
    const hb2 = P(chassis, 0.415, 0.32); // 把端
    g.moveTo(hb1.x, hb1.y);
    g.lineTo(hb2.x, hb2.y);
    g.stroke({ width: 0.055, color: C.COLOR_INK, cap: 'round' });

    // 骑手（渲染层跟随车身姿态 + 惯性摆动，不参与物理）：
    // 加速度→目标摆角（帧间 vx 差分，60fps 渲染帧近似）→弹簧平滑；躯干/头/腿绕座位 pivot 摆，
    // 手臂终点钉在握把位（身体晃手不离把）
    if (!riderGone) {
      const vx = play.snapshot().vx;
      const target = Math.max(-C.RIDER_LEAN_MAX, Math.min(C.RIDER_LEAN_MAX, (vx - this.lastDrawVx) * C.RIDER_LEAN_GAIN));
      this.lastDrawVx = vx;
      this.riderLean += (target - this.riderLean) * Math.min(1, dt * 10);
      const pivX = -0.1;
      const pivY = 0.2; // 座位 pivot（局部）
      const lc = Math.cos(this.riderLean);
      const ls = Math.sin(this.riderLean);
      const rot = (lx: number, ly: number) =>
        P(chassis, pivX + (lx - pivX) * lc - (ly - pivY) * ls, pivY + (lx - pivX) * ls + (ly - pivY) * lc);
      // 火柴人可读性核心：骑手叠在黑壳上，黑上黑=融合成一坨。线段全部收集后先统一画白描边层
      // （+0.05 halo，Limbo rim 手法）再统一画黑层——腿/躯干在车壳内部也有轮廓，交叉点不缺口；
      // 白背景上白 halo 隐形，不破坏剪影。
      const sticks: [planck.Vec2, planck.Vec2, number][] = [];
      const seg = (a: planck.Vec2, b: planck.Vec2, w: number) => sticks.push([a, b, w]);
      seg(rot(0.03, 0.72), rot(-0.148, 0.272), 0.045); // 躯干（上端伸进头底 0.07 连出颈，头不浮空）
      seg(rot(-0.148, 0.272), rot(0.12, 0.1), 0.04); // 大腿（膝收在座位前下方，不横跨车壳）
      seg(rot(0.12, 0.1), rot(0.04, -0.2), 0.038); // 小腿（脚垂到脚踏位，露出车壳底缘）
      seg(rot(0.03, 0.66), P(chassis, 0.415, 0.32), 0.038); // 臂=单线（肩→把端，火柴人标准；两段臂+躯干围三角显坨）
      const hd = rot(0.05, 0.88); // 骑手整体 ×1.2（车壳 ×0.85 缩小后腿脚露出、头身比更夸张）
      // ---- 白描边层（先画全部；逐条按线宽+halo，分离圈每边 ~1.8px）----
      for (const [a, b, w] of sticks) {
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke({ width: w + 0.045, color: 0xffffff, cap: 'round' });
      }
      disc(g, hd.x, hd.y, C.RIDER_HEAD_R + 0.05, 0xffffff); // 头白分离圈
      // ---- 黑线层（后画全部）----
      for (const [a, b, w] of sticks) {
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke({ width: w, color: C.COLOR_INK, cap: 'round' });
      }
      disc(g, hd.x, hd.y, C.RIDER_HEAD_R, C.COLOR_INK);
      // 握把套最后叠画：盖住臂端白 halo，手「握住」黑握把
      const g1 = P(chassis, 0.385, 0.245);
      g.moveTo(g1.x, g1.y);
      g.lineTo(hb2.x, hb2.y);
      g.stroke({ width: 0.09, color: C.COLOR_INK, cap: 'round' });
    }
  }

  drawRagdoll(play: PlayWorld) {
    const g = this.ragdoll;
    g.clear();
    const parts = play.ragdollParts;
    if (parts.length === 0) return;
    const [torso, head, armL, armR, thighL, thighR] = parts;
    // ragdoll 同骑手：线段收集 → 白描边层（+0.06 halo，黑地形/黑壳上可读）→ 黑线层
    const sticks: [planck.Vec2, planck.Vec2, number][] = [];
    const line = (a: planck.Vec2, b: planck.Vec2, w: number) => sticks.push([a, b, w]);
    // 躯干（物理 halfH 0.32，端点即视觉端点）
    const ta = torso.getWorldPoint(Vec2(0, 0.32));
    const tb = torso.getWorldPoint(Vec2(0, -0.32));
    line(ta, tb, 0.06);
    // 颈 + 双侧直肢大字：线画到肢体**末端**（肢体 body 中心=中段，只画到中心会缺半个
    // 肢体——2026-11-08 直肢版「小 V」根因）。末端=local(0,+halfH)：肢体从关节沿 dir(ang)
    // 伸展，中心=anchor+dir*half，故末端沿 dir 再伸 half
    const tip = (b: planck.Body, half: number) => b.getWorldPoint(Vec2(0, half));
    const hp = head.getPosition();
    line(ta, hp, 0.04);
    line(ta, tip(armL, 0.22), 0.04);
    line(ta, tip(armR, 0.22), 0.04);
    line(tb, tip(thighL, 0.25), 0.045);
    line(tb, tip(thighR, 0.25), 0.045);
    for (const [a, b, w] of sticks) {
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke({ width: w + 0.06, color: 0xffffff, cap: 'round' });
    }
    disc(g, hp.x, hp.y, C.RAGDOLL_HEAD_R + 0.05, 0xffffff); // 头白分离圈
    for (const [a, b, w] of sticks) {
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke({ width: w, color: C.COLOR_INK, cap: 'round' });
    }
    disc(g, hp.x, hp.y, C.RAGDOLL_HEAD_R, C.COLOR_INK);
  }
}
