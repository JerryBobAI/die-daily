/**
 * 物理核心：planck.js 世界构建（地形/尖刺/旗/跷跷板/摩托），
 * 固定步长推进，死亡判定（尖刺 / 坠落 / 翻覆），死亡 ragdoll 生成。
 */
import * as planck from 'planck';
import { LevelDef, surfaceYAt } from './levels';
import * as C from './constants';

const { Vec2, World, CircleShape, PolygonShape, BoxShape, EdgeShape } = planck;

// 碰撞类别
export const CAT = {
  TERRAIN: 0x0001,
  BIKE: 0x0002,
  WHEEL: 0x0004,
  SPIKE: 0x0008,
  FLAG: 0x0010,
  RAGDOLL: 0x0020,
  SEESAW: 0x0040,
} as const;

export type DeathReason = 'spike' | 'head' | 'fall' | 'flip';

export interface BikeRig {
  chassis: planck.Body;
  rearWheel: planck.Body;
  frontWheel: planck.Body;
  rearJoint: planck.WheelJoint;
  frontJoint: planck.WheelJoint;
}

export interface ChassisSnapshot {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
}

export class PlayWorld {
  world: planck.World;
  bike!: BikeRig;
  def: LevelDef;
  grounded = false;
  /** 本次尝试是否用过同按跳跃（图鉴彩蛋类型判定：跳跃后摔死分流 STUNT'D / 跳着过旗 HOP FINISH；
   *  PlayWorld 随 loadLevel 重建，天然按「一次尝试」口径重置） */
  usedHop = false; // 图鉴彩蛋类型标记：地面双按跳跃或空中双按收紧，任一彩蛋动作用过即置位
  /** 同按跳跃边沿状态：上一步是否左右同按（触发起跳后须松开任一键才可再跳） */
  private bothPrev = false;
  flipTimer = 0;
  /** 落地事件（重落地才记录）：step 后 consumeLanding 消费 */
  private wasGrounded = false;
  private lastVy = 0;
  private pendingLand: { x: number; y: number; vy: number } | null = null;
  /** 死亡 ragdoll 的部件（渲染层读取；整世界重建时随之清除） */
  ragdollParts: planck.Body[] = [];
  /** ragdoll 头（死亡演出：头触地即提前定格） */
  ragdollHead: planck.Body | null = null;
  /** 跷跷板板体（渲染层每帧重画；不画出来=玩家看到隐形地面，L10 用户反馈「缺口怎么反弹」根因） */
  seesawPlanks: planck.Body[] = [];
  /** 跷跷板慢蹭惩罚（与 planks 同序）：销 joint 引用（超时 destroy 直坠）/ 板跨度（内缩防擦边）/ 慢速累计 / 已塌标记 */
  private seesawJoints: planck.RevoluteJoint[] = [];
  private seesawSpans: [number, number][] = [];
  private seesawSlowT: number[] = [];
  private seesawGone: boolean[] = [];
  /** 隐形平台（渲染层按 revealT 画显形描边；压过显形淡出=「隐形但可发现」的视觉契约） */
  hiddenPlats: { body: planck.Body; x1: number; x2: number; y: number; revealT: number; revealX: number }[] = [];
  /** 塌落桥板体（渲染层每帧重画板位姿+裂纹） */
  fallBridgePlanks: planck.Body[] = [];
  /** contact 回调只能打标记，step 结束后再消费（planck 锁定期间禁止改世界） */
  private pendingSpike: planck.Vec2 | null = null;
  private pendingClearFlag = false;
  /** 刹车防翻辅助状态（滞回）：翘尾过深时自动松前刹，模拟骑手重心后坐 */
  private brakeCut = false;
  /** 刹车按住步数（60Hz）：捏闸行程——前刹扭矩随按住时长渐强 */
  private brakeSteps = 0;
  /** 本步是否在刹车（供胎痕特效） */
  private braking = false;
  /** 空翻累计（rad）：空中累加 |角度增量|，落地达标给反馈 */
  private airRotAcc = 0;
  /** 骑手头持续触地计时（s）：拖行即死，见 updateHeadDrag */
  private headTouchT = 0;
  /** 头系死通道（独立于 pendingSpike，2026-11-14）：头拖行超时/扎头栽地置位，
   *  consumeDeath 里尖刺优先——同帧头碰真刺+头蹭地过四门控时归 spike（真扎刺
   *  是更具体死因），复用单通道会互相覆写、死因由回调顺序决定 */
  private pendingHead: planck.Vec2 | null = null;
  private pendingSkid: { x: number; y: number } | null = null;
  private pendingScrape: { x: number; y: number; dir: number } | null = null;
  private pendingFlip: { x: number; y: number; turns: number } | null = null;
  private pendingStunt: { x: number; y: number; kind: 'hop' | 'tuck' } | null = null;
  private tuckShown = false; // 收紧浮字每尝试只弹一次（持续按住不重复刷屏）

  constructor(def: LevelDef) {
    this.def = def;
    this.world = new World({ gravity: Vec2(0, C.GRAVITY_Y) });
    this.buildTerrain();
    this.buildSeesaws();
    this.buildHiddenPlats();
    this.buildFallBridge();
    this.buildFlag();
    this.buildBike();
    this.world.on('begin-contact', this.onContact);
  }

  // ---- 构建 ---------------------------------------------------------------

  private buildTerrain() {
    for (const [x1, y1, x2, y2, mark] of this.def.segments) {
      let yb: number;
      const yt1 = y1;
      const yt2 = y2;
      if (mark === 'bridge') {
        yb = yt1 - C.BRIDGE_THICKNESS; // 薄板桥（段标记声明，不再坐标硬编码）
      } else {
        yb = Math.min(y1, y2) - C.TERRAIN_DEPTH;
      }
      const poly = new PolygonShape([
        Vec2(x1, yb),
        Vec2(x2, yb),
        Vec2(x2, yt2),
        Vec2(x1, yt1),
      ]);
      const body = this.world.createBody({ type: 'static' });
      body.createFixture(poly, { friction: 0.9, userData: { tag: 'terrain' } });
    }
    if (this.def.walls) {
      for (const [x, yb, yt] of this.def.walls) {
        const h = (yt - yb) / 2;
        const body = this.world.createBody({ type: 'static', position: Vec2(x, yb + h) });
        body.createFixture(new BoxShape(0.3, h), {
          friction: 0.4,
          userData: { tag: 'terrain' },
        });
      }
    }
    for (const [x1, x2, y] of this.def.spikes) {
      const w = x2 - x1;
      const body = this.world.createBody({ type: 'static', position: Vec2((x1 + x2) / 2, y) });
      body.createFixture(new BoxShape(w / 2, C.SPIKE_SENSOR_H / 2, Vec2(0, C.SPIKE_SENSOR_H / 2)), {
        isSensor: true,
        filterCategoryBits: CAT.SPIKE,
        userData: { tag: 'spike' },
      });
    }
  }

  private buildSeesaws() {
    if (!this.def.seesaws) return;
    for (const s of this.def.seesaws) {
      const half = s.len / 2;
      const plank = this.world.createBody({
        type: 'dynamic',
        position: Vec2(s.x, s.y + 0.1),
        angle: s.angle ?? 0, // 初始下垂角（正=左垂右翘）：挑战板的「车重压翘」入口姿态
      });
      plank.createFixture(new BoxShape(half, 0.09), {
        density: 0.7,
        friction: 0.9,
        filterCategoryBits: CAT.SEESAW,
        // TERRAIN：板端需能搁在对岸平台边缘
        filterMaskBits: CAT.BIKE | CAT.WHEEL | CAT.RAGDOLL | CAT.TERRAIN,
        userData: { tag: 'seesaw' },
      });
      this.seesawPlanks.push(plank);
      const pivot = this.world.createBody({ type: 'static', position: Vec2(s.x, s.y) });
      const joint = this.world.createJoint(
        new planck.RevoluteJoint(
          { enableLimit: true, lowerAngle: (-17 * Math.PI) / 180, upperAngle: (17 * Math.PI) / 180 },
          pivot,
          plank,
          Vec2(s.x, s.y),
        ),
      ) as planck.RevoluteJoint;
      this.seesawJoints.push(joint);
      this.seesawSpans.push([s.x - half + 0.3, s.x + half - 0.3]);
      this.seesawSlowT.push(0);
      this.seesawGone.push(false);
    }
  }

  /** 隐形平台：静态薄板物理存在、默认不画（level 只给 [x1,y,x2]），轮子压过 begin-contact 置 revealT */
  private buildHiddenPlats() {
    if (!this.def.hiddenPlats) return;
    for (const [x1, y, x2] of this.def.hiddenPlats) {
      const body = this.world.createBody({ type: 'static', position: Vec2(0, 0) });
      body.createFixture(
        new BoxShape((x2 - x1) / 2, C.BRIDGE_THICKNESS / 2, Vec2((x1 + x2) / 2, y - C.BRIDGE_THICKNESS / 2)),
        { friction: 0.9, filterCategoryBits: CAT.TERRAIN, userData: { tag: 'hiddenPlat' } },
      );
      this.hiddenPlats.push({ body, x1, x2, y, revealT: -1, revealX: x1 });
    }
  }

  /** 塌落桥：N 段多米诺薄板（各自角限锁死），车心碾过段中点 → destroyJoint 整段直坠 */
  private fallBridgeJoints: planck.RevoluteJoint[] = []; // 与 planks/triggers/gone 同序（单桥 N 段）
  private fallBridgeTriggers: number[] = []; // 段中心 x：车心碾过即崩该段
  private fallBridgeGone: boolean[] = [];
  private buildFallBridge() {
    if (!this.def.fallBridge) return;
    for (const fb of this.def.fallBridge) {
      // N 段多米诺：车心碾过段中点 → destroyJoint 整段直坠（自由落体，比绕锚翻落干脆）。
      // 不绕锚翻的原因：车压板时高抓地胎把板「钉」住，翻落追不上车速（车过沿时板才 12°，实测踩过）。
      // 板体跨度离两岸沿 0.22/0.32（段直坠 x 不变，不蹭岸）；段间 0.03 缝（防初始互撞+车碾缝微颠=裂纹暗示）
      const x0 = fb.x1 + 0.22;
      const x1 = fb.x2 - 0.32;
      const segW = (x1 - x0) / C.FALL_BRIDGE_SEGS;
      const cy = fb.y - C.FALL_BRIDGE_THICK / 2;
      for (let i = 0; i < C.FALL_BRIDGE_SEGS; i++) {
        const sx1 = x0 + i * segW;
        const w = segW - 0.03;
        const cx = sx1 + segW / 2;
        const plank = this.world.createBody({ type: 'dynamic', position: Vec2(cx, cy) });
        plank.createFixture(new BoxShape(w / 2, C.FALL_BRIDGE_THICK / 2), {
          density: 1.2,
          friction: 0.9,
          filterCategoryBits: CAT.TERRAIN,
          filterMaskBits: CAT.BIKE | CAT.WHEEL | CAT.RAGDOLL | CAT.TERRAIN,
          userData: { tag: 'seesaw' }, // 头撞桥=扎头死语义复用（段崩坠时头磕段）
        });
        const anchor = this.world.createBody({ type: 'static', position: Vec2(cx, cy) });
        const j = new planck.RevoluteJoint(
          { enableLimit: true, lowerAngle: 0, upperAngle: 0 },
          anchor,
          plank,
          Vec2(cx, cy),
        );
        this.world.createJoint(j);
        this.fallBridgeJoints.push(j);
        this.fallBridgePlanks.push(plank);
        this.fallBridgeTriggers.push(cx);
        this.fallBridgeGone.push(false);
      }
    }
  }

  private buildFlag() {
    const { x, y } = this.def.flag;
    // 旗杆贴地：flag.y 按地形段顶写，终点段是斜坡时（L7 末段下坡）杆底悬空——按地形插值落点
    const gy = surfaceYAt(this.def, x);
    const body = this.world.createBody({ type: 'static', position: Vec2(x, gy > -1e8 ? gy : y) });
    body.createFixture(new BoxShape(0.55, 1.05, Vec2(0.1, 1.05)), {
      isSensor: true,
      filterCategoryBits: CAT.FLAG,
      userData: { tag: 'flag' },
    });
  }

  private buildBike() {
    const s = this.def.spawn;
    const base = Vec2(s.x, s.y + 0.78); // 轮底离地 ~0.06m 落下贴地（轮锚 -0.3 + 半径 0.42）
    const chassis = this.world.createBody({ type: 'dynamic', position: base, angle: s.angle ?? 0 });
    chassis.createFixture(new BoxShape(C.CHASSIS_HALF_W, C.CHASSIS_HALF_H), {
      density: C.CHASSIS_DENSITY,
      friction: C.CHASSIS_FRICTION,
      filterCategoryBits: CAT.BIKE,
      userData: { tag: 'chassis' },
    });
    // 骑手质量块：抬高质心——急刹翘尾（stoppie）/起步抬头（wheelie）由此而来
    chassis.createFixture(
      new BoxShape(C.RIDER_BLOCK.HALF_W, C.RIDER_BLOCK.HALF_H, Vec2(C.RIDER_BLOCK.CX, C.RIDER_BLOCK.CY)),
      {
        density: C.RIDER_BLOCK.DENSITY,
        friction: C.CHASSIS_FRICTION,
        filterCategoryBits: CAT.BIKE,
        userData: { tag: 'chassis' },
      },
    );
    chassis.setLinearDamping(C.CHASSIS_AIR_DAMPING);
    // 骑手头部 sensor：渲染层骑手的头所在位置（REQUEST：头部触尖刺即死）。
    // 半径 0.20 贴渲染头 0.23（旧 0.13 太小：视觉头已蹭地、sensor 未触，拖行计时晚启动=体感拖更久）
    chassis.createFixture(new CircleShape(Vec2(0.05, 0.62), 0.2), {
      isSensor: true,
      density: 0,
      filterCategoryBits: CAT.BIKE,
      userData: { tag: 'head' },
    });

    const mkWheel = (lx: number) =>
      this.world.createBody({
        type: 'dynamic',
        position: Vec2(base.x + lx, base.y + C.WHEEL_ANCHOR_Y),
      });
    const rearWheel = mkWheel(C.REAR_WHEEL_X);
    const frontWheel = mkWheel(C.FRONT_WHEEL_X);
    for (const w of [rearWheel, frontWheel]) {
      w.createFixture(new CircleShape(C.WHEEL_RADIUS), {
        density: C.WHEEL_DENSITY,
        friction: C.WHEEL_FRICTION,
        restitution: C.WHEEL_RESTITUTION,
        filterCategoryBits: CAT.WHEEL,
        userData: { tag: 'wheel' },
      });
    }

    const mkSuspension = (wheel: planck.Body, maxTorque: number) =>
      this.world.createJoint(
        new planck.WheelJoint(
          {
            enableMotor: true,
            motorSpeed: 0,
            maxMotorTorque: maxTorque,
            frequencyHz: C.SUSPENSION_HZ,
            dampingRatio: C.SUSPENSION_DAMPING,
          },
          chassis,
          wheel,
          wheel.getPosition(),
          Vec2(0, 1),
        ),
      ) as planck.WheelJoint;

    const rearJoint = mkSuspension(rearWheel, C.MAX_DRIVE_TORQUE);
    const frontJoint = mkSuspension(frontWheel, 0);
    this.bike = { chassis, rearWheel, frontWheel, rearJoint, frontJoint };
  }

  // ---- contact ------------------------------------------------------------

  private onContact = (contact: planck.Contact) => {
    const fa = contact.getFixtureA();
    const fb = contact.getFixtureB();
    const ta = (fa.getUserData() as { tag?: string } | null)?.tag;
    const tb = (fb.getUserData() as { tag?: string } | null)?.tag;
    const pair = (a: string, b: string) => (ta === a && tb === b) || (ta === b && tb === a);

    if (pair('spike', 'chassis') || pair('spike', 'head') || pair('spike', 'wheel')) {
      const wm = contact.getWorldManifold(undefined as never); // 运行时 wm=wm||new 走 planck 自建完整 WorldManifold（自传对象缺 separations 必炸）
      const p = wm && wm.points.length > 0 ? wm.points[0] : this.bike.chassis.getPosition();
      this.pendingSpike = Vec2(p.x, p.y);
    } else if (pair('head', 'terrain') || pair('head', 'seesaw')) {
      // 扎头死四门控：①头砸在朝上的面 ②车头朝下扎（俯角>50°）③下坠中（vy<-3）④车心贴近接触面（<1m）。
      // 法线单门控拦不住「撞台缘顶角」（顶角法线也朝上）；vy 单门控拦不住飞跃下落段（vy 必负）；
      // 姿态+vy 也拦不住「飞跃下落段俯冲撞对岸台缘顶角」——正常飞跃就是这个姿态（2026-11-08 用户四报半空 OVER）。
      // 真扎头的本质=车已贴地、头插在车身下方；飞跃中车心距接触面 1m+，④把它拦下（接触点取 manifold 首点）
      const wm = contact.getWorldManifold(undefined as never);
      const ny = wm ? wm.normal.y : 1;
      const headOnTop = ta === 'head' ? ny < -0.5 : ny > 0.5; // normal 方向 A→B：head 为 A 时朝下=头在面上方
      const a = this.bike.chassis.getAngle();
      const norm = Math.atan2(Math.sin(a), Math.cos(a));
      const noseDown = norm < (-50 * Math.PI) / 180;
      const falling = this.bike.chassis.getLinearVelocity().y < -3;
      const cp = wm && wm.points.length > 0 ? wm.points[0] : null;
      const closeGround = cp ? this.bike.chassis.getPosition().y - cp.y < 1.0 : true;
      if (headOnTop && noseDown && falling && closeGround) {
        // 扎头死走独立 pendingHead 通道归 head（2026-11-14）：跳转体头朝下栽地是摔死
        // 不是扎刺，原复用 pendingSpike 又不置头死标记 → 无刺关也会记 SPIKED（L1 真
        // 机实锤）；归 head 后 doDeath 的彩蛋分流（usedHop→STUNT'D）自动覆盖扎头特技失败
        const hp = this.bike.chassis.getWorldPoint(Vec2(0.05, 0.62));
        this.pendingHead = Vec2(hp.x, hp.y);
      }
    } else if (pair('wheel', 'hiddenPlat') || pair('chassis', 'hiddenPlat')) {
      // 压过显形：记录接触平台与接触点（draw 按 revealT 画淡出描边，显形窗口以接触点为中心）。
      // points 必须预填 Vec2：实体接触 pointCount≥1，planck 内部直接写 points[i].x（空数组=炸；
      // spike/head 分支不炸是因为它们是 sensor，无 manifold 点）
      const f = ta === 'hiddenPlat' ? fa : fb;
      const idx = this.hiddenPlats.findIndex((h) => h.body === f.getBody());
      if (idx >= 0) {
        // 无参调 getWorldManifold：planck 内部自建完整 WorldManifold（normal/points/separations）。
        // 自传对象必炸——separations 缺字段时 planck 写 separations[0] 报 undefined（实测踩过）
        const wm = contact.getWorldManifold(undefined as never);
        const h = this.hiddenPlats[idx];
        h.revealT = 0;
        h.revealX = wm && wm.points[0] ? wm.points[0].x : this.bike.chassis.getPosition().x;
      }
    } else if (pair('flag', 'chassis') || pair('flag', 'wheel') || pair('flag', 'head')) {
      this.pendingClearFlag = true;
    }
  };

  /** step 后调用：返回本步触发的死亡（若有多条同时触发，尖刺优先） */
  consumeDeath(): { reason: DeathReason; point: planck.Vec2 } | null {
    if (this.pendingSpike) {
      const p = this.pendingSpike;
      this.pendingSpike = null;
      this.pendingHead = null; // 同帧头系死并触发时真扎刺优先（更具体死因）
      return { reason: 'spike', point: p };
    }
    const h = this.pendingHead;
    this.pendingHead = null;
    if (h) return { reason: 'head', point: h };
    const pos = this.bike.chassis.getPosition();
    if (pos.y < this.def.killY) {
      return { reason: 'fall', point: Vec2(pos.x, pos.y) };
    }
    return null;
  }

  consumeClear(): boolean {
    const c = this.pendingClearFlag;
    this.pendingClearFlag = false;
    return c;
  }

  /**
   * 每步更新翻覆计时；返回是否已超过时限。
   * 分层判定（2026-11-08）：空中翻滚=特技不计；有支撑（轮或车身触地）时 |角度|>100° 累计 1.5s 判死，
   * 正立区间只轻衰减——绕后轮转圈每圈净累计，无法靠扫过正立区间洗白；躺平朝天（轮悬空、车身触地）也计时。
   */
  updateFlipTimer(dt: number): boolean {
    const supported = this.grounded || this.bodyTouching(this.bike.chassis);
    if (!supported) return this.flipTimer >= C.FLIP_TIME_LIMIT;
    const a = this.bike.chassis.getAngle();
    const norm = Math.atan2(Math.sin(a), Math.cos(a));
    if (Math.abs(norm) > C.FLIP_ANGLE_LIMIT) {
      this.flipTimer += dt;
    } else {
      this.flipTimer = Math.max(0, this.flipTimer - dt * 0.2);
    }
    return this.flipTimer >= C.FLIP_TIME_LIMIT;
  }

  get flipRatio(): number {
    return Math.min(1, this.flipTimer / C.FLIP_TIME_LIMIT);
  }

  /**
   * 骑手头持续触地判定（2026-11-08 用户反馈「头着地拖行 ~2s 才 OVER」）：
   * begin-contact 的扎头四门控只拦「俯角扎地」（防飞跃误判），头贴地蹭行（vy≈0、
   * 俯角不足）全不满足 → 拖到 flip 计满 1.5s 才死。正常飞跃撞台缘是瞬时弹开
   * （<0.2s），头贴地超过 HEAD_DRAG_LIMIT = 人已倒地，物理上必死——持续时长是
   * 「拖行」与「误弹开」的本质区别，四门控保持不动。
   * 计时滞回：接触断开不清零而是 0.5 倍速衰减——真实翻车头蹭地颠簸断断续续，
   * 每次断线归零会把实际触发拖到远超门限（用户体感「不止 0.6s」根因）；
   * 衰减率 0.5：颠簸断续仍净累计（3 倍衰减时断比涨快，触发被拖长实测 569ms）。
   * 返回是否判死（置 pendingHead，死因 head、爆闪在头位置）。
   */
  updateHeadDrag(dt: number): boolean {
    let touching = false;
    let ce = this.bike.chassis.getContactList();
    while (ce) {
      const c = ce.contact;
      if (c.isTouching()) {
        const ta = (c.getFixtureA().getUserData() as { tag?: string } | null)?.tag;
        const tb = (c.getFixtureB().getUserData() as { tag?: string } | null)?.tag;
        const other = ta === 'head' ? tb : tb === 'head' ? ta : null;
        if (other === 'terrain' || other === 'seesaw') {
          touching = true;
          break;
        }
      }
      ce = ce.next;
    }
    // 纯 on-累计（不清零不衰减）：翻滚中磕碰蹭地视觉上就是拖行，必须计入——
    // 旧滞回衰减会让断续蹭地计时基本不涨（用户体感「拖行起码 1s」主因）。
    // 弹开误判风险复核：正常飞跃头离地窗口 <0.2s < 门限 0.28，纯累计不回归「半空 OVER」
    if (touching) this.headTouchT += dt;
    if (this.headTouchT >= C.HEAD_DRAG_LIMIT) {
      const hp = this.bike.chassis.getWorldPoint(Vec2(0.05, 0.62));
      this.pendingHead = Vec2(hp.x, hp.y);
      return true;
    }
    return false;
  }

  // ---- 操控 ---------------------------------------------------------------

  drive(left: boolean, right: boolean, hopIntent = true) {
    const { chassis, rearWheel, frontWheel, rearJoint, frontJoint } = this.bike;
    // 同按跳跃（2026-11-13 用户裁决彩蛋）：左右同时按住的瞬间整车 +Δv 起跳——
    // 水平速度原样保留（速度 0 就是原地跳），空中照旧遵循翻车即死；边沿触发，
    // 松开任一键才能再跳（落地连按住不连跳）。
    // 姿态差=手指时序差（同日裁决保持纯物理，不衰减 ω）：both 成立前先按的那只
    // 手已单独生效几帧——先油门=带前倾 ω、先刹车=带后仰 ω、真同时=纯垂直，
    // 空中无回正力矩，起跳 ω 原样带到落地（有意识的技巧，不是随机）
    const both = left && right;
    // 跳跃须两键按下时差在同步窗口内（hopIntent）：行驶中按住油门补按刹车是常规
    // 减速操作，不触发彩蛋跳跃（2026-11-14 用户裁决「都没有按时再同时按才算」）
    if (both && !this.bothPrev && this.grounded && hopIntent) {
      for (const b of [chassis, rearWheel, frontWheel]) {
        b.applyLinearImpulse(Vec2(0, C.JUMP_DV * b.getMass()), b.getWorldCenter(), true);
      }
      this.usedHop = true; // 图鉴彩蛋类型标记（本次尝试用过跳跃）
      const p0 = chassis.getWorldCenter();
      this.pendingStunt = { x: p0.x, y: p0.y + 1.2, kind: 'hop' }; // HOP! 浮字（与 FLIP! 同款即时动作提示）
    }
    this.bothPrev = both;
    // 同按=跳跃姿态：完全旁路油门/刹车电机——起跳步 grounded 仍为 true，起步 boost
    // 电机反作用扭矩（最高 ~17.6 N·m）会把 chassis 踢得狂转，静止跳当场转体摔死
    // （2026-11-13 trace 实锤 ang 0→203° 头触地）；俯仰扭矩同按本就抵消，电机置
    // coast（同松键）后跳起即为纯抛物线，落地松键恢复常规操控
    if (both) {
      this.braking = false;
      // 空中同按=收紧加速旋转（2026-11-13 用户裁决表演层，与地面同按=跳跃语义对称；
      // 花样滑冰收臂隐喻）：朝 ω 当前方向施加大扭矩——只放大已有旋转不创造旋转
      // （|ω| 低于门槛无效果，角动量守恒），想快转须先单键起转再同按收紧，两步
      // 操作=技巧深度；|ω| 达上限停扭防失控，松开任一键单按反向照旧空中刹车控角
      if (!this.grounded) {
        const w = chassis.getAngularVelocity();
        if (Math.abs(w) > C.AIR_TUCK_MIN_W && Math.abs(w) < C.AIR_TUCK_MAX_W) {
          // 收紧实际生效（|ω| 过门槛）才是彩蛋动作：空中误触一帧但无旋转（ω 不达标、
          // 物理上什么都没发生）不标记——否则后续 flip/head 死亡被误偷进 STUNT'D
          this.usedHop = true;
          chassis.applyTorque(Math.sign(w) * C.AIR_TUCK_TORQUE);
          if (!this.tuckShown) { // TUCK! 浮字：收紧首次实际生效弹一次
            this.tuckShown = true;
            const pc = chassis.getWorldCenter();
            this.pendingStunt = { x: pc.x, y: pc.y + 1.2, kind: 'tuck' };
          }
        }
      }
      rearJoint.setMotorSpeed(0);
      rearJoint.setMaxMotorTorque(C.COAST_BRAKE_TORQUE);
      rearJoint.enableMotor(true);
      frontJoint.setMotorSpeed(0);
      frontJoint.setMaxMotorTorque(C.COAST_BRAKE_TORQUE);
      frontJoint.enableMotor(true);
      return;
    }
    // 电机只在地面上调：空中切电机（尤其左键倒转）会给车身反向力矩、加剧栽头
    this.braking = false;
    if (this.grounded) {
      if (right) {
        rearJoint.setMotorSpeed(C.MOTOR_SPEED);
        // 起步弹射（连续衰减制）：低速时扭矩 ×(1+1.8×(1-wv/阈值))——wv=0 时 ×2.8 猛油翘头，轮速上来线性回落，无恒高扭矩窗口
        const wv = Math.abs(rearWheel.getAngularVelocity());
        const boost = Math.max(0, 1 - wv / C.LAUNCH_WV_THRESHOLD);
        rearJoint.setMaxMotorTorque(C.MAX_DRIVE_TORQUE * (1 + (C.LAUNCH_TORQUE_MULT - 1) * boost));
        rearJoint.enableMotor(true);
      } else if (left) {
        if (chassis.getLinearVelocity().x > C.BRAKE_ENTER_VX) {
          // 前进中：左键=锁轮刹车（先刹后倒）
          this.braking = true;
          // 防翻辅助（滞回）：俯角 < -25° 前后刹一起松（骑手重心后坐），回到 -15° 内恢复 → 稳态翘尾带 -15~-25°
          const a = chassis.getAngle();
          const norm = Math.atan2(Math.sin(a), Math.cos(a));
          if (norm < C.STOPPIE_CUT_ANGLE) this.brakeCut = true;
          else if (norm > C.STOPPIE_CUT_RECOVER) this.brakeCut = false;
          // 捏闸行程：前后刹扭矩随按住时长一起渐强——轻点平稳减速，长按才深翘尾
          this.brakeSteps++;
          const hold = Math.min(1, this.brakeSteps * C.PHYS_STEP / C.BRAKE_RAMP_TIME);
          const rearT = C.BRAKE_MIN_TORQUE + (C.BRAKE_TORQUE - C.BRAKE_MIN_TORQUE) * hold;
          const frontT = C.BRAKE_FRONT_MIN_TORQUE + (C.BRAKE_FRONT_TORQUE - C.BRAKE_FRONT_MIN_TORQUE) * hold;
          rearJoint.setMotorSpeed(0);
          rearJoint.setMaxMotorTorque(this.brakeCut ? C.BRAKE_CUT_TORQUE : rearT);
          rearJoint.enableMotor(true);
          frontJoint.setMotorSpeed(0);
          frontJoint.setMaxMotorTorque(this.brakeCut ? C.BRAKE_FRONT_CUT_TORQUE : frontT);
          frontJoint.enableMotor(true);
          if (this.brakeCut) chassis.applyTorque(C.STOPPIE_RECOVER_TORQUE); // 过临界后重力助翻，松刹不够，须主动后坐拉回
        } else {
          // 低速/停/已倒滚：倒车（俯角深时先不给倒车扭矩——倒车反扭矩前倾，会带着余势栽头）
          this.brakeCut = false;
          this.brakeSteps = 0;
          const a = chassis.getAngle();
          const norm = Math.atan2(Math.sin(a), Math.cos(a));
          rearJoint.setMotorSpeed(C.REVERSE_SPEED);
          rearJoint.setMaxMotorTorque(norm < C.STOPPIE_CUT_ANGLE ? 0 : C.MAX_DRIVE_TORQUE);
          rearJoint.enableMotor(true);
          // 前轮电机禁用：刹车分支的满扭矩 26 残留会把前轮强拖倒转、干扰倒车
          frontJoint.setMotorSpeed(0);
          frontJoint.setMaxMotorTorque(0);
          frontJoint.enableMotor(false);
        }
      } else {
        // 松键：发动机制动（锁速 0 温和扭矩），替代断电自由滑行。
        // 俯角还深时纯滑行（0 扭矩）：锁轮制动会抵消重力恢复矩，车缓缓后翻越临界；松闸=骑手前倾压回车头
        this.brakeCut = false;
        this.brakeSteps = 0;
        const a = chassis.getAngle();
        const norm = Math.atan2(Math.sin(a), Math.cos(a));
        const coastT = norm < C.STOPPIE_COAST_ANGLE ? 0 : C.COAST_BRAKE_TORQUE;
        rearJoint.setMotorSpeed(0);
        rearJoint.setMaxMotorTorque(coastT);
        rearJoint.enableMotor(true);
        // 前轮扭矩必须显式重置：刹车分支的满扭矩 26 若残留，前轮被伺服锁死持续强制动（松开后缓翻的帮凶）
        frontJoint.setMotorSpeed(0);
        frontJoint.setMaxMotorTorque(coastT);
        frontJoint.enableMotor(true);
      }
    }

    // 俯仰：REQUEST——右=油门/前倾，左=倒车/后倾；地面弱化
    const torque = this.grounded ? C.AIR_LEAN_TORQUE * C.GROUND_LEAN_SCALE : C.AIR_LEAN_TORQUE;
    if (right) chassis.applyTorque(-torque);
    if (left) chassis.applyTorque(torque);
  }

  step(dt: number) {
    const preAngle = this.bike.chassis.getAngle();
    this.world.step(dt, C.VELOCITY_ITERATIONS, C.POSITION_ITERATIONS);
    // 隐形平台显形计时衰减（begin-contact 每次接触重置）
    for (const h of this.hiddenPlats) {
      if (h.revealT >= 0) {
        h.revealT += dt;
        if (h.revealT >= C.HIDDEN_REVEAL_T) h.revealT = -1;
      }
    }
    // 假桥崩塌：车心碾过段中点 → 该段 destroyJoint 直坠。车全程踩在崩塌波前：
    // 全速（~10m/s）最后段塌时车头离对岸沿 ~1m，坠 ~0.1m 擦沿冲出；慢速跟段坠 ~0.5m 撞沿立面死
    if (this.fallBridgePlanks.length > 0) {
      const px = this.bike.chassis.getPosition().x;
      for (let i = 0; i < this.fallBridgeTriggers.length; i++) {
        if (!this.fallBridgeGone[i] && px > this.fallBridgeTriggers[i]) {
          this.fallBridgeGone[i] = true;
          this.world.destroyJoint(this.fallBridgeJoints[i]);
        }
      }
    }
    // 跷跷板慢蹭惩罚：板上近乎静止超时 → 解除角度限位，板绕支点自由翻转（2026-11-12 用户
    // 裁决「整体都掉不符合物理学」——destroyJoint 脱销坠落已弃，销必须保持连接）。
    // 车重把所坐端压下、板转过陡角（~45°）后车顺坡滑落进坑底刺；fallBridge 直坠是因为
    // 全速碾过「翻落追不上车速」，慢蹭车速≈0 翻转追得上，故此处用翻落。
    // 物理滑落不存在于限位内：17°（tan=0.31）<< 胎-板摩擦 0.9，慢蹭者会被自己压出的
    // 斜桥（右端搭对岸沿）托住——2026-11-12 用户截图实锤「还是不掉」。
    // 时机挑战口径（2026-11-08 裁决）：板上蓄力犹豫=死；全油 7-9、中速 4-6 穿越均不触发。
    if (this.seesawPlanks.length > 0) {
      const p = this.bike.chassis.getPosition();
      const v = this.bike.chassis.getLinearVelocity();
      const speed = Math.hypot(v.x, v.y);
      for (let i = 0; i < this.seesawPlanks.length; i++) {
        if (this.seesawGone[i]) continue;
        const [sx1, sx2] = this.seesawSpans[i];
        if (speed < C.SEESAW_CRAWL_V && p.x > sx1 && p.x < sx2) {
          this.seesawSlowT[i] += dt;
          if (this.seesawSlowT[i] >= C.SEESAW_CRAWL_T) {
            this.seesawGone[i] = true;
            this.seesawJoints[i].enableLimit(false);
          }
        } else {
          this.seesawSlowT[i] = 0;
        }
      }
    }
    const grounded = this.wheelTouching(this.bike.rearWheel) || this.wheelTouching(this.bike.frontWheel);
    // 重落地检测：离地→着地且下落速度大（供尘土粒子；vy 供镜头震动按冲击分级）
    if (grounded && !this.wasGrounded && this.lastVy < -3.5) {
      const p = this.bike.chassis.getPosition();
      this.pendingLand = { x: p.x, y: p.y - 0.6, vy: this.lastVy };
    }
    // 空翻累计：空中每步累加 |角度增量|，落地达标给反馈（特技正反馈）
    if (!grounded) {
      this.airRotAcc += Math.abs(this.bike.chassis.getAngle() - preAngle);
    } else if (!this.wasGrounded && this.airRotAcc > 0) {
      const deg = (this.airRotAcc * 180) / Math.PI;
      if (deg >= C.FLIP_NEED_DEG) {
        const p = this.bike.chassis.getPosition();
        this.pendingFlip = { x: p.x, y: p.y + 1.2, turns: Math.floor(deg / 360) };
      }
      this.airRotAcc = 0;
    }
    // 刹车拖滑：后轮自身触地+刹车中+轮已锁死 → 产出胎痕接点（每步一个，渲染层连线）。
    // 不能用全局 grounded（任一轮触地）——翘尾急刹时后轮悬空会在空中画胎（2026-11-08 用户抓拍）
    if (this.wheelTouching(this.bike.rearWheel) && this.braking && Math.abs(this.bike.rearWheel.getAngularVelocity()) < C.SKID_LOCK_WV) {
      const rw = this.bike.rearWheel.getPosition();
      this.pendingSkid = { x: rw.x, y: rw.y - C.WHEEL_RADIUS + 0.04 };
    }
    // 车身擦地：chassis 触地且还在滑 → 溅火花
    if (this.bodyTouching(this.bike.chassis) && Math.abs(this.bike.chassis.getLinearVelocity().x) > C.SCRAPE_MIN_VX) {
      const p = this.bike.chassis.getPosition();
      this.pendingScrape = { x: p.x, y: p.y - 0.25, dir: Math.sign(this.bike.chassis.getLinearVelocity().x) };
    }
    this.wasGrounded = grounded;
    this.lastVy = this.bike.chassis.getLinearVelocity().y;
    this.grounded = grounded;
  }

  consumeLanding(): { x: number; y: number; vy: number } | null {
    const l = this.pendingLand;
    this.pendingLand = null;
    return l;
  }

  /** 刹车胎痕接点（后轮锁死拖滑时每步产出） */
  consumeSkid(): { x: number; y: number } | null {
    const s = this.pendingSkid;
    this.pendingSkid = null;
    return s;
  }

  /** 车身擦地火花事件（含滑行方向） */
  consumeScrape(): { x: number; y: number; dir: number } | null {
    const s = this.pendingScrape;
    this.pendingScrape = null;
    return s;
  }

  /** 空翻落地成功事件（turns = 完整圈数） */
  consumeFlip(): { x: number; y: number; turns: number } | null {
    const f = this.pendingFlip;
    this.pendingFlip = null;
    return f;
  }

  /** 彩蛋动作事件（hop=双按跳起 / tuck=空中收紧首次生效） */
  consumeStunt(): { x: number; y: number; kind: 'hop' | 'tuck' } | null {
    const s = this.pendingStunt;
    this.pendingStunt = null;
    return s;
  }

  private wheelTouching(wheel: planck.Body): boolean {
    return this.bodyTouching(wheel);
  }

  private bodyTouching(body: planck.Body): boolean {
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching()) continue;
      const fa = c.getFixtureA();
      const fb = c.getFixtureB();
      if (fa.isSensor() || fb.isSensor()) continue;
      return true;
    }
    return false;
  }

  snapshot(): ChassisSnapshot {
    const p = this.bike.chassis.getPosition();
    const v = this.bike.chassis.getLinearVelocity();
    return { x: p.x, y: p.y, angle: this.bike.chassis.getAngle(), vx: v.x, vy: v.y };
  }

  /** 死亡瞬间：把骑手拆成 ragdoll 抛飞（REQUEST：revolute 串联小刚体组） */
  spawnRagdoll() {
    const { chassis } = this.bike;
    const p = chassis.getPosition();
    const a = chassis.getAngle();
    const v = chassis.getLinearVelocity();
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const local = (lx: number, ly: number): planck.Vec2 =>
      Vec2(p.x + lx * cos - ly * sin, p.y + lx * sin + ly * cos);

    const opt = {
      density: 0.9,
      friction: 0.6,
      filterCategoryBits: CAT.RAGDOLL,
      filterMaskBits: CAT.TERRAIN | CAT.SEESAW,
      filterGroupIndex: -8,
    };
    const mk = (pos: planck.Vec2, halfW: number, halfH: number, angle = a) => {
      const b = this.world.createBody({ type: 'dynamic', position: pos, angle });
      b.createFixture(new BoxShape(halfW, halfH), opt);
      b.setLinearVelocity(v);
      return b;
    };

    // 部件整体放大：链身高 ~2m（车长 1.7m）——炸裂感的量级基础（之前 1.1m 比车还小）。
    // 出生锚点 hip 仍取车身 local（人从车上炸出去），姿态角世界系（见下）
    const hip = local(-0.19, 0.1);

    // 部件沿伸展方向偏移半长放置：body 中心=肢体中段而非关节锚点。
    // 之前臂 body 放在肩点（躯干上）、腿 body 放在髋点——渲染「躯干端→部件中心」
    // 全是躯干内的短线，四肢角度怎么调都不可见（2026-11-08 棒棒糖根因）
    // 双侧直肢大字（2026-11-08 用户裁决「四肢要展开」）：之前单侧肢体（一条臂两段+
    // 一条腿两段）无论怎么调角度都没有展开感；改双臂 V 举 + 双腿八字直肢（肘膝不弯
    // 反而更像爆炸大字），部件数不变。
    // 姿态角全部用世界系（躯干直立+四肢放射），不随死亡瞬间车身姿态走——车倒插死时
    // 大字跟着倒挂收拢，展开感全毁（实测 L5）
    const torso = mk(hip, 0.09, 0.32, 0);
    const dir = (ang: number) => Vec2(-Math.sin(ang), Math.cos(ang));
    const shoulder = Vec2(hip.x + 0.02, hip.y + 0.64);
    const neckW = Vec2(hip.x, hip.y + 0.78);
    const head = this.world.createBody({
      type: 'dynamic',
      position: neckW,
      angle: 0,
      bullet: true, // 高抛坠落每步位移 ~0.14m 可超半径，CCD 防隧穿地面
    });
    head.createFixture(new CircleShape(C.RAGDOLL_HEAD_R), opt); // 物理=视觉口径：视觉圆大物理圆小=「头陷进地里」（2026-11-08 用户反馈）
    head.setLinearVelocity(v);
    this.ragdollHead = head;
    const limb = (anchor: planck.Vec2, ang: number, half: number, halfW: number) => {
      const d = dir(ang);
      return mk(Vec2(anchor.x + d.x * half, anchor.y + d.y * half), halfW, half, ang);
    };
    // 动态姿态（2026-11-08 用户裁决「按 OVER 物理动态调整，不能每次都一样」）：
    // 基础大字角（臂 V ±1.15 / 腿八字 ±2.1）叠加三重扰动——①翻滚方向偏置：车怎么翻
    // 四肢整体往哪边甩；②车速甩臂：高速冲死臂张更开（腿响应减半）；③每肢体独立随机
    // 抖动 ±0.35rad：同场景两次死姿势也不同
    const w = chassis.getAngularVelocity();
    const spinBias = Math.max(-0.6, Math.min(0.6, w * 0.25));
    const speedKick = Math.max(-0.4, Math.min(0.4, Math.abs(v.x) * 0.035));
    const jitter = (m: number) => (Math.random() * 2 - 1) * m;
    const armA = 1.15 + speedKick;
    const legA = 2.1 + speedKick * 0.5;
    const armL = limb(shoulder, -(armA + jitter(0.35)) + spinBias, 0.22, 0.04); // 左臂左上举（V 字）
    const armR = limb(shoulder, armA + jitter(0.35) + spinBias, 0.22, 0.04); // 右臂右上举（V 字张开）
    const thighL = limb(hip, legA + jitter(0.35) + spinBias, 0.25, 0.05); // 左腿左下伸
    const thighR = limb(hip, -(legA + jitter(0.35)) + spinBias, 0.25, 0.05); // 右腿右下伸（八字张开）

    const joint = (ba: planck.Body, bb: planck.Body, anchor: planck.Vec2, lo: number, hi: number) =>
      this.world.createJoint(
        new planck.RevoluteJoint(
          { enableLimit: true, lowerAngle: lo, upperAngle: hi },
          ba,
          bb,
          anchor,
        ),
      );

    joint(torso, head, neckW, -0.6, 0.6);
    joint(torso, armL, shoulder, -2.4, 2.4);
    joint(torso, armR, shoulder, -2.4, 2.4);
    joint(torso, thighL, hip, -2.6, 2.6);
    joint(torso, thighR, hip, -2.6, 2.6);

    // 抛飞（2026-11-08 用户裁决：要夸张飞出去的炸裂感，别贴着车掉下来）：高抛+前空翻，
    // 垂直 8.5 m/s 抛高 ~3.6m；部件速度差小（团状飞出），形态靠异向自旋翻滚散开
    const fling = Vec2(v.x * 0.85 + 3.5, Math.abs(v.y) * 0.35 + 8.5);
    // 抛飞统一 fling：revolute joint 每帧把部件拉回锚点，速度差方案无效（实测 6 部件挤 0.5m 球内），
    // 形态只由初始角度+角速度差决定——初始姿态即 0.55s 抓帧目标姿态（空中大字/超人飞）
    torso.setLinearVelocity(fling);
    head.setLinearVelocity(Vec2(fling.x * 1.05, fling.y * 1.1)); // 头微领先
    armL.setLinearVelocity(fling);
    armR.setLinearVelocity(fling);
    thighL.setLinearVelocity(fling);
    thighR.setLinearVelocity(fling);
    // 自旋微差：0.55s 内躯干前翻 ~25°（之前 -2 转 63° 把后摆腿转贴躯干轴=「一根棍」观感），
    // 四肢相对小摆——大字姿态保持住。基础值耦合死亡瞬间车身角速度（翻得猛人甩得猛，限幅）
    // + 每部件随机微差，与肢体抖动一起保证每次 OVER 姿态不同
    const spin = -0.8 + Math.max(-8, Math.min(8, w)) * 0.25;
    const rj = (m: number) => jitter(m);
    torso.setAngularVelocity(spin + rj(0.3));
    head.setAngularVelocity(spin * 0.6 + rj(0.3));
    armL.setAngularVelocity(spin * 1.6 + rj(0.5));
    armR.setAngularVelocity(spin * 0.9 + rj(0.5));
    thighL.setAngularVelocity(spin * 1.1 + rj(0.5));
    thighR.setAngularVelocity(spin * 1.6 + rj(0.5));
    this.ragdollParts = [torso, head, armL, armR, thighL, thighR];
    // 出生位置钳到地面上方：扎头/倒插死时 local 锚点旋转后可能入地，出生即埋飞不起来（2026-11-08 实测 ragdoll 贴车）
    for (const b of this.ragdollParts) {
      const p0 = b.getPosition();
      const sy = this.surfaceYAt(p0.x);
      if (sy > -1e9 && p0.y < sy + 0.3) b.setPosition(Vec2(p0.x, sy + 0.3));
    }
  }

  /** x 处地形表面高度（单一真源在 levels.surfaceYAt，物理与渲染共用） */
  private surfaceYAt(x: number): number {
    return surfaceYAt(this.def, x);
  }

  /** ragdoll 头砸地（触地+下落中）：死亡演出提前定格触发。须带 vy<0——出生点与台面重叠时
   *  头「出生即接触」但正向上抛（vy>0），若不算速度扎头死会在 0.02s 就定格、ragdoll 没起飞（2026-11-08 实测） */
  ragdollHeadImpact(): boolean {
    if (!this.ragdollHead) return false;
    let ce = this.ragdollHead.getContactList();
    let touch = false;
    while (ce) {
      if (ce.contact.isTouching()) {
        touch = true;
        break;
      }
      ce = ce.next;
    }
    if (!touch) return false;
    return this.ragdollHead.getLinearVelocity().y < 0;
  }
}
