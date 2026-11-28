/**
 * DieDaily W1 — 全部手感/视觉数值集中表。
 * 来源标注：REQUEST = 需求规格原文给定的值；ESTIMATED = 原型手感估计值（见 app/MECHANICS.md）。
 */

// ---- 世界与物理步进 ------------------------------------------------------
export const PHYS_STEP = 1 / 60; // REQUEST：固定步长 1/60，accumulator 模式
export const GRAVITY_Y = -10; // ESTIMATED：Box2D 默认重力，摩托车速偏快需压顶速
export const VELOCITY_ITERATIONS = 8; // ESTIMATED：默认求解精度
export const POSITION_ITERATIONS = 3; // ESTIMATED：默认求解精度

// ---- 摩托几何（米） -------------------------------------------------------
export const WHEEL_RADIUS = 0.42; // ESTIMATED：越野摩托视觉/通过半径
export const REAR_WHEEL_X = -0.62; // ESTIMATED：chassis 局部坐标，后轮锚点
export const FRONT_WHEEL_X = 0.62; // ESTIMATED：前轮锚点（轴距 1.24 m）
export const WHEEL_ANCHOR_Y = -0.3; // ESTIMATED：轮锚点低于车身中心（等效抬高质心，压住 wheelie 反扭矩）
export const CHASSIS_HALF_W = 0.68; // ESTIMATED：车身碰撞盒半宽
export const CHASSIS_HALF_H = 0.16; // ESTIMATED：车身碰撞盒半高

// ---- 摩托质量与驱动 -------------------------------------------------------
export const CHASSIS_DENSITY = 2.8; // ESTIMATED：车身压得住悬挂，行驶不飘
export const WHEEL_DENSITY = 1.1; // ESTIMATED：轮相对轻，起步有冲劲
export const WHEEL_FRICTION = 2.4; // ESTIMATED：越野胎高抓地（1.5→2.4：翘尾稳态深度 = atan(μ_mix)-质心角，低 μ 时物理极限只有 -13° 翘不起来）
export const WHEEL_RESTITUTION = 0; // ESTIMATED：不弹跳
export const CHASSIS_FRICTION = 0.2; // ESTIMATED：车身擦地低摩擦
export const MOTOR_SPEED = -33; // ESTIMATED：rad/s，y-up 世界前进=顺时针=负值，顶速 ≈13.9 m/s
export const REVERSE_SPEED = 19; // ESTIMATED：倒车=逆时针=正值，更慢
export const MAX_DRIVE_TORQUE = 8; // ESTIMATED：贴摩擦极限（μN≈13N → 临界 5.5 N·m），防反扭矩后翻
export const BRAKE_TORQUE = 32; // ESTIMATED：后刹满行程扭矩
export const BRAKE_MIN_TORQUE = 10; // ESTIMATED：轻刹扭矩（前后一起渐强：只渐前刹会让后轮猛锁产生大角速度余势，松开后翻越不可救）
export const BRAKE_FRONT_TORQUE = 26; // ESTIMATED：前刹满行程扭矩（长按捏满：62N 贴 μ2.4 摩擦极限 57N → 稳态翘尾 ~22°，过冲触防翻辅助）
export const BRAKE_FRONT_MIN_TORQUE = 8; // ESTIMATED：轻刹前轮扭矩（19N → 减速度 ~5.5，平稳减速不翘尾）
export const BRAKE_RAMP_TIME = 0.45; // ESTIMATED：捏闸行程（按住此时长后前后刹扭矩从 MIN 升满——轻点平稳减速，长按深翘尾）
export const STOPPIE_CUT_ANGLE = (-25 * Math.PI) / 180; // ESTIMATED：防翻辅助触发俯角（模拟骑手重心后坐：翘尾过深自动松前刹）
export const STOPPIE_CUT_RECOVER = (-15 * Math.PI) / 180; // ESTIMATED：恢复角（滞回防抖）
export const BRAKE_CUT_TORQUE = 5; // ESTIMATED：防翻辅助介入时的后刹残余扭矩（前后一起松，否则质心过 -36° 垂线重力接管不可逆）
export const BRAKE_FRONT_CUT_TORQUE = 2; // ESTIMATED：防翻辅助介入时的前刹残余扭矩
export const STOPPIE_RECOVER_TORQUE = 14; // ESTIMATED：cut 期间主动回正扭矩（骑手大力后坐拉把；需 > 过临界后的最大重力助翻矩 ~11 N·m）
export const STOPPIE_COAST_ANGLE = (-6 * Math.PI) / 180; // ESTIMATED：松闸后俯角仍超此值时纯滑行（0 扭矩）——锁轮制动会抵消重力恢复矩，车缓缓后翻越临界角（实测轻点松开翻到 -130° 的根因）
export const LAUNCH_TORQUE_MULT = 2.2; // ESTIMATED：起步弹射峰值倍率（连续衰减：低速 ×2.2 随轮速线性回落到 ×1；3.0 抬头 19° 用户裁决收敛到 ~10°）
export const LAUNCH_WV_THRESHOLD = 12; // ESTIMATED：弹射衰减区间（wv 0→12 rad/s 内扭矩从峰值降到基值）
export const BRAKE_ENTER_VX = 0.5; // ESTIMATED：车速高于此视为「前进中」，左键判刹车（旧轮速判定会被伺服锁轮欺骗：锁死后 wv=0 切倒车，刹车只生效 50ms）
export const COAST_BRAKE_TORQUE = 1.0; // ESTIMATED：松键发动机制动扭矩（替代断电滑行；2.5 时滑行减速 ~2.3 m/s² 太强——L5 坡顶松油滑行坠池、半坡停摆，Drive Mad 式手感=松油几乎不减速）
export const AIR_LEAN_TORQUE = 24; // ESTIMATED：空中俯仰扭矩 N·m（16→24 用户反馈调姿态吃力）
export const JUMP_DV = 4.5; // ESTIMATED：同按跳跃 Δv m/s（g=10 下跳高 ~1m；水平速度不动——速度 0 原地跳纯好玩，2026-11-13 用户彩蛋裁决）
export const HOP_SYNC_MS = 100; // ESTIMATED：HOP 同按同步窗口——两键按下时差超此值视为行驶中补按另一键（常规减速），不触发跳跃彩蛋（2026-11-14 用户裁决）
export const AIR_TUCK_TORQUE = 48; // ESTIMATED：空中同按收紧扭矩 N·m（单键俯仰 24/α≈18，收紧须两倍才「夸张」；setAngularVelocity 直推会被悬挂约束吃掉 80%，扭矩走求解器自然分布）
export const AIR_TUCK_MAX_W = 12; // ESTIMATED：收紧角速度上限 rad/s（690°/s——0.9s 滞空转 ~1.7 圈，大跳 1.5s 3 圈，表演够炸且不失控）
export const AIR_TUCK_MIN_W = 0.6; // ESTIMATED：收紧生转门槛 rad/s（低于此不加速——角动量守恒：收臂只放大已有旋转不创造旋转，防悬空同按自转怪象）
export const GROUND_LEAN_SCALE = 0.18; // ESTIMATED：着地压头（0.25 全油门只抬 2° 太死；0.18 净抬头 ~3.7 → 平衡点 ~76° 戏剧性 wheelie，松油门回落）
// 骑手质量块：质心抬高（离地 ~0.95m）——急刹 stoppie / 油门 wheelie 的物理前提
export const RIDER_BLOCK = { HALF_W: 0.3, HALF_H: 0.22, CX: -0.1, CY: 0.36, DENSITY: 5.2 }; // ESTIMATED：~1.37kg，质心高→临界减速度 ~5.9 m/s²，急刹必翘尾
export const CHASSIS_AIR_DAMPING = 0.06; // ESTIMATED：空气阻力（顶速微降，高速更沉）

// ---- 悬挂（REQUEST 起步值） ----------------------------------------------
export const SUSPENSION_HZ = 4.5; // REQUEST：wheel joint frequencyHz ~4.5
export const SUSPENSION_DAMPING = 0.6; // REQUEST：wheel joint dampingRatio ~0.6

// ---- 死亡判定 ------------------------------------------------------------
// DEATH_RESET_DELAY 已废（2026-11-08 用户裁决）：死亡即定格大图展示，空格/点击才重开，无自动重生
export const DEATH_SHOT_SPIKE = 0.55; // ESTIMATED：尖刺/扎头死抓帧（0.18 时 ragdoll 还贴车没飞起来；统一到抛飞舒展点）
export const DEATH_SHOT_HEAD = 0.25; // ESTIMATED：头拖行死专用抓帧（ragdoll 出生已贴地不需要抛飞时间，0.25s 展开够看；用户再裁「拖行起码 1s」后从 0.35 收紧）
export const DEATH_SHOT_FLIP = 0.55; // ESTIMATED：人车分离抓帧（ragdoll 抛高 ~3.6m 顶点 0.85s，0.55s 接近顶点最舒展）
export const DEATH_SHOT_FALL = 0.3; // ESTIMATED：坠落死抓帧（车出屏、坑口+vignette 残影）
export const FLIP_ANGLE_LIMIT = (100 * Math.PI) / 180; // REQUEST：±100°
export const FLIP_TIME_LIMIT = 1.5; // REQUEST：翻覆持续 1.5 秒
export const HEAD_DRAG_LIMIT = 0.28; // ESTIMATED：骑手头持续触地判死时长（2026-11-08「头着地拖行 2s 才 OVER」：四门控只拦扎头，蹭行漏网拖到 flip 计满；正常飞跃撞台缘瞬时弹开 <0.2s，持续 0.28s=人已倒地必死。用户裁决收紧到 0.28 留弹开区分余量）
export const DEFAULT_KILL_Y = -12; // ESTIMATED：chassis 中心坠落出界（关卡可覆盖）

// ---- 通关结算 ------------------------------------------------------------
export const CLEAR_FREEZE = 1.3; // REQUEST：触碰绿旗画面定格（0.5→1.3s：庆祝彩带+CLEAR 字要录进 SAVE VIDEO，2026-11-08 用户反馈）
export const CONFETTI_LIFE = 1.1; // ESTIMATED：通关彩带飘落时长（略短于 CLEAR_FREEZE，播完刚好收卡）

// ---- 相机 ----------------------------------------------------------------
export const CAM_LOOKAHEAD = 0.38; // ESTIMATED：按车速前瞻（秒×速度）
export const CAM_LERP_X = 6.5; // ESTIMATED：横向跟随指数收敛速率 /s
export const CAM_LERP_Y = 2.4; // ESTIMATED：纵向轻微跟随速率 /s
export const VIEW_HEIGHT_M = 9; // ESTIMATED：竖向可见米数（决定像素比）

// ---- 尺寸/视觉（米；颜色为 REQUEST 规格） --------------------------------
export const COLOR_BG = 0xffffff; // REQUEST：纯白背景
export const COLOR_TERRAIN = 0x111111; // REQUEST：地形纯黑剪影
export const COLOR_SPIKE = 0xe53935; // REQUEST：尖刺红
export const COLOR_FLAG = 0x43a047; // REQUEST：终点绿
export const COLOR_INK = 0x111111; // REQUEST：黑剪影统一色
export const TERRAIN_DEPTH = 10; // ESTIMATED：地形向下拉伸深度（米）
export const SPIKE_W = 0.55; // ESTIMATED：单个尖刺底宽（米）
export const SPIKE_H = 0.42; // ESTIMATED：单个尖刺高（米）
export const SPIKE_SENSOR_H = 0.3; // ESTIMATED：尖刺伤害判定高度（略矮于尖，宽容）
export const FLAG_POLE_H = 2.1; // ESTIMATED：旗杆高
export const FLAG_W = 0.92; // ESTIMATED：旗面宽
export const FLAG_H = 0.6; // ESTIMATED：旗面高
export const BRIDGE_THICKNESS = 0.3; // ESTIMATED：窄桥板厚（L5）
export const HIDDEN_REVEAL_T = 1.5; // ESTIMATED：隐形平台压过显形保持时长（全速过 6m 板期间不隐）
export const FALL_BRIDGE_SEGS = 4; // ESTIMATED：假桥崩塌段数（车心碾过段中点该段整段直坠——绕锚翻落被高抓地胎钉住追不上车，实测踩过）
export const FALL_BRIDGE_THICK = 0.24; // ESTIMATED：假桥板厚（半厚 0.12）

// ---- 骑手（渲染层 + ragdoll） --------------------------------------------
export const RIDER_HEAD_R = 0.23; // ESTIMATED：渲染头半径（火柴人化大头；物理 head sensor 独立定 0.20 于 world.ts 贴渲染头，判定口径不受渲染影响）
export const RIDER_LIMB_W = 0.04; // ESTIMATED：四肢线宽（火柴人化：0.055 收细）
export const RAGDOLL_HEAD_R = 0.26; // ESTIMATED：ragdoll 头渲染/物理共用半径（链身高 ~2m 配套；物理≠视觉时视觉圆埋地=「头陷进地里」）
export const RAGDOLL_SCALE = 0.62; // ESTIMATED：ragdoll 相对骑手绘制的质量缩放

// ---- 特效包（2026-11-08 用户全选：胎痕胎烟/骑手惯性/擦地火花/空翻反馈） ----
export const SKID_LOCK_WV = 3; // ESTIMATED：后轮角速度低于此视为锁死拖滑（rad/s）
export const SKID_COLOR = 0x2a2a2a; // ESTIMATED：胎痕深灰（黑白世界里的疤）
export const SKID_WIDTH = 0.09; // ESTIMATED：胎痕线宽
export const SKID_LIFE = 8; // ESTIMATED：胎痕存活时长 s（2026-11-08 用户裁决：不搞永久疤，逐渐淡出消失）
export const SKID_GAP = 1.5; // ESTIMATED：接点距离超此视为断线（重开/瞬移）
export const SMOKE_LIFE = 0.7; // ESTIMATED：胎烟粒子寿命 s
export const SPARK_LIFE = 0.35; // ESTIMATED：火花粒子寿命 s
export const SCRAPE_MIN_VX = 2; // ESTIMATED：车身触地且车速高于此溅火花
export const FLIP_NEED_DEG = 340; // ESTIMATED：空中累计旋转达标（留 20° 宽容）
export const FLIP_TEXT_T = 0.9; // ESTIMATED：FLIP! 文字上飘时长 s
export const SEESAW_CRAWL_V = 2; // ESTIMATED：跷跷板慢蹭车速阈值（全油过板 7-9、中速 4-6 均不触发）
export const SEESAW_CRAWL_T = 0.9; // ESTIMATED：板上近乎静止宽限（蓄力犹豫=死，同决策关口径）
export const RIDER_LEAN_MAX = 0.3; // ESTIMATED：骑手惯性摆动上限 rad（±17°）
export const RIDER_LEAN_GAIN = 0.9; // ESTIMATED：加速度→摆角增益（帧间差分 d(vx)×此值）

// ---- 镜头震动（trauma² 模型：强度=平方克制叠加；双 sin 叠加替代 Perlin 免新增依赖） ----
export const SHAKE_MAX_OFFSET = 0.42; // ESTIMATED：满 trauma 最大偏移（米）
export const SHAKE_FREQ = 22; // ESTIMATED：噪声时间倍率（越大抖得越碎）
export const SHAKE_DECAY = 1.3; // ESTIMATED：trauma 每秒线性衰减（0.85 → ~0.65s 消完）
export const SHAKE_DEATH = 0.85; // ESTIMATED：死亡瞬间注入 trauma（平方后强度 0.72，首版 0.55 用户反馈不够明显）
export const SHAKE_LAND_MIN = 0.2; // ESTIMATED：重落地 trauma 下限档（触发阈值=落地事件 3.5 m/s）
export const SHAKE_LAND_MAX = 0.5; // ESTIMATED：重落地 trauma 满档（vy 10 m/s）
export const SHAKE_LAND_VY_MAX = 10; // ESTIMATED：落地冲击满档速度 m/s（线性映射 MIN→MAX）

// ---- 对外分享 ----
// DECIDED(2026-11-28)：对外出口一律 CG 游戏页——国内可直连、分享回流喂 Basic Launch 指标；
// itch 淡出不再打理。桌面卡片 SHARE X 按钮用；移动端走 navigator.share 系统面板不经过此常量。
export const SHARE_URL = 'https://www.crazygames.com/game/diedaily';
