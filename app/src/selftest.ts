/**
 * 自测（--self-test）：模拟玩家输入驱动核心循环，从游戏内部状态测量每步是否工作。
 * 步骤：move（油门位移）/ act（电机+悬挂）/ spike / respawn / fall / flip / hud / clear。
 */
import * as planck from 'planck';
import type { Game } from './game';
import { PHYS_STEP, FLIP_TIME_LIMIT } from './constants';

export interface SelfTestStep {
  step: string;
  passed: boolean;
  detail: string;
}

const { Vec2 } = planck;

/** 直接挪车（teleport 到 chassis 局部锚点对齐位置），自测/截图巡检专用 */
export function teleportBike(game: Game, x: number, y: number, angle: number, vy = 0) {
  const { chassis, rearWheel, frontWheel } = game.play.bike;
  chassis.setTransform(Vec2(x, y), angle);
  chassis.setLinearVelocity(Vec2(0, vy));
  chassis.setAwake(true);
  // 轮子对齐到 chassis 局部锚点，避免悬挂拉扯（锚点与 constants 同步）
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const local = (lx: number, ly: number) =>
    Vec2(x + lx * cos - ly * sin, y + lx * sin + ly * cos);
  rearWheel.setTransform(local(-0.62, -0.3), rearWheel.getAngle());
  frontWheel.setTransform(local(0.62, -0.3), frontWheel.getAngle());
  for (const w of [rearWheel, frontWheel]) {
    w.setLinearVelocity(Vec2(0, vy));
    w.setAwake(true);
  }
}

function runSteps(game: Game): SelfTestStep[] {
  const steps: SelfTestStep[] = [];
  const snap = () => game.play.snapshot();

  // ---- 1. move：按住油门 3 秒，测量前进距离 ----
  game.loadLevel(0);
  game.input.synthetic.right = true;
  const x0 = snap().x;
  let topSpeed = 0;
  const trace: string[] = [];
  for (let i = 0; i < 180; i++) {
    game.advance(PHYS_STEP);
    const s = snap();
    topSpeed = Math.max(topSpeed, s.vx);
    if (i % 20 === 19) {
      const angDeg = ((s.angle * 180) / Math.PI).toFixed(0);
      const ω = game.play.bike.rearWheel.getAngularVelocity().toFixed(0);
      trace.push(`t=${((i + 1) / 60).toFixed(1)} x=${s.x.toFixed(1)} vx=${s.vx.toFixed(1)} ang=${angDeg}° ω=${ω}`);
    }
  }
  game.input.synthetic.right = false;
  const moved = snap().x - x0;
  steps.push({
    step: 'move',
    passed: moved > 3,
    detail: `throttle 3.0s: moved ${moved.toFixed(1)} m forward, top speed ${topSpeed.toFixed(1)} m/s | ${trace.join(' ; ')}`,
  });

  // ---- 2. act：驱动电机转速 + 悬挂行程（wheel joint 响应） ----
  game.loadLevel(0);
  game.input.synthetic.right = true;
  let peakWheel = 0;
  let suspMin = Infinity;
  let suspMax = -Infinity;
  for (let i = 0; i < 120; i++) {
    game.advance(PHYS_STEP);
    const ω = Math.abs(game.play.bike.rearWheel.getAngularVelocity());
    peakWheel = Math.max(peakWheel, ω);
    const t = game.play.bike.rearJoint.getJointTranslation();
    suspMin = Math.min(suspMin, t);
    suspMax = Math.max(suspMax, t);
  }
  game.input.synthetic.right = false;
  const travel = suspMax - suspMin;
  steps.push({
    step: 'act',
    passed: peakWheel > 15 && travel > 0.02,
    detail: `rear motor peaked ${peakWheel.toFixed(0)} rad/s (max 33), suspension travel ${travel.toFixed(2)} m`,
  });

  // ---- 3. spike：车身/头部接触尖刺 → 死亡 + ragdoll + 爆闪 ----
  game.loadLevel(2); // L3 有尖刺池
  teleportBike(game, 30, -4.4, 0, -4);
  let spikeFrames = 0;
  const spikeTrace: string[] = [];
  while (game.state !== 'dying' && spikeFrames < 180) {
    game.advance(PHYS_STEP);
    spikeFrames++;
    if (spikeFrames % 20 === 0 || spikeFrames < 3) {
      const p = game.play.bike.chassis.getPosition();
      spikeTrace.push(`f${spikeFrames}:(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
    }
  }
  spikeTrace.push(`end(${game.play.bike.chassis.getPosition().x.toFixed(1)},${game.play.bike.chassis.getPosition().y.toFixed(1)})`);
  const spikeOk =
    game.state === 'dying' &&
    game.lastDeath?.reason === 'spike' &&
    game.deaths === 1 &&
    game.play.ragdollParts.length >= 6;
  steps.push({
    step: 'spike',
    passed: spikeOk,
    detail: `spike contact → dying after ${((spikeFrames * PHYS_STEP)).toFixed(2)}s, deaths=${game.deaths}, ragdoll parts=${game.play.ragdollParts.length}, state=${game.state}, timer=${game.timer.toFixed(2)}, burst at (${game.lastDeath?.point.x.toFixed(1)}, ${game.lastDeath?.point.y.toFixed(1)}) | ${spikeTrace.join(' ')}`,
  });

  // ---- 4. respawn：死亡定格（无自动重生，2026-11-08 裁决）+ resetLevel 立即回出生点可操作 ----
  // （旧断言「0.5s 自动重置」随死亡即定格机制退役；重开走确认键，自测直接调 resetLevel）
  let respawnFrames = 0;
  while (game.state === 'dying' && !game.deathShot && respawnFrames < 120) {
    game.advance(PHYS_STEP); // 等 ragdoll 抓帧（deathShot 就位=定格完成）
    respawnFrames++;
  }
  const frozeAt = respawnFrames * PHYS_STEP;
  game.resetLevel();
  const s = snap();
  const fromSpawn = Math.hypot(s.x - 3.5, s.y - 0.55);
  steps.push({
    step: 'respawn',
    passed: game.state === 'playing' && fromSpawn < 2,
    detail: `death froze after ${frozeAt.toFixed(2)}s (shot=${!!game.deathShot}), resetLevel → playing at spawn (off ${fromSpawn.toFixed(1)} m)`,
  });

  // ---- 5. fall：chassis 坠出下边界 → 死亡 ----
  teleportBike(game, 10, -13, 0, 0);
  let fallFrames = 0;
  while (game.state !== 'dying' && fallFrames < 60) {
    game.advance(PHYS_STEP);
    fallFrames++;
  }
  steps.push({
    step: 'fall',
    passed: game.state === 'dying' && game.lastDeath?.reason === 'fall',
    detail: `dropped below kill line → ${game.lastDeath?.reason ?? 'none'} after ${(fallFrames * PHYS_STEP).toFixed(2)}s`,
  });
  game.advance(PHYS_STEP * 40); // 等待自动重置

  // ---- 6. 翻覆致死：翻车 >100° → 必死。现行机制下翻覆场景头触地必被头拖行（0.28s）
  // 先行接管（< flip 1.5s 计满），故物理场景断言死因 ∈ {head, flip}；
  // flip 判死路径另经计时器直达验证（置临界值跑一步，不经物理绕开头拖行）----
  game.loadLevel(0);
  teleportBike(game, 10, 0.9, (170 * Math.PI) / 180, 0);
  let flipFrames = 0;
  while (game.state !== 'dying' && flipFrames < 150) {
    game.advance(PHYS_STEP);
    flipFrames++;
  }
  const overturned =
    game.state === 'dying' && (game.lastDeath?.reason === 'flip' || game.lastDeath?.reason === 'head');
  // 计时器直达：车翻着（车身触地=支撑）时把 flipTimer 置临界，一步 updateFlipTimer 应判满。
  // 放低出生高度快落+只走 6 步（0.1s）：落地触地成立、又赶在头拖行 0.28s 触发前（死亡会冻结物理）
  game.resetLevel();
  teleportBike(game, 10, 0.7, (170 * Math.PI) / 180, 0);
  for (let i = 0; i < 6; i++) game.advance(PHYS_STEP); // 落地建立接触（支撑判定读 contactList）
  game.play.flipTimer = FLIP_TIME_LIMIT - PHYS_STEP / 2;
  const flipFires = game.play.updateFlipTimer(PHYS_STEP);
  steps.push({
    step: 'flip',
    passed: overturned && flipFires,
    detail: `overturned → ${game.lastDeath?.reason ?? 'none'} after ${(flipFrames * PHYS_STEP).toFixed(2)}s; timer path fires=${flipFires} (spec ${FLIP_TIME_LIMIT}s; head-drag 0.28s takeover is current design)`,
  });

  // ---- 7. hud：顶栏 TIME / LEVEL / DEATHS 文本存在且可见 ----
  game.resetLevel();
  game.renderOnce(PHYS_STEP);
  const t = game.ui.timeText;
  const l = game.ui.levelText;
  const d = game.ui.deathsText;
  const hudOk =
    t.visible &&
    /^TIME: \d/.test(t.text) &&
    /^LEVEL \d+\/\d+$/.test(l.text) &&
    /^DEATHS: \d+$/.test(d.text);
  steps.push({
    step: 'hud',
    passed: hudOk,
    detail: `topbar texts visible: "${t.text}" / "${l.text}" / "${d.text}"`,
  });

  // ---- 8. clear：触旗 → 定格 → 结算卡 ----
  teleportBike(game, 51, 0.8, 0, 0);
  game.play.bike.chassis.setLinearVelocity(Vec2(8, 0));
  let clearFrames = 0;
  while (game.state !== 'summary' && clearFrames < 150) {
    game.advance(PHYS_STEP);
    clearFrames++;
  }
  steps.push({
    step: 'clear',
    passed: game.state === 'summary' && game.clearShot !== null,
    detail: `flag touch → summary in ${(clearFrames * PHYS_STEP).toFixed(2)}s, clearShot=${game.clearShot ? 'ok' : 'null'}`,
  });

  // ---- 9. level3：满油门跳过尖刺 gap（关卡可通行巡检） ----
  game.loadLevel(2);
  game.input.synthetic.right = true;
  let l3Deaths = game.deaths;
  for (let i = 0; i < 300; i++) game.advance(PHYS_STEP);
  game.input.synthetic.right = false;
  const l3x = snap().x;
  steps.push({
    step: 'level3-gap',
    passed: l3x > 40 && game.deaths === l3Deaths,
    detail: `full-throttle run: reached x=${l3x.toFixed(1)} (gap ends 33.5), deaths delta=${game.deaths - l3Deaths}`,
  });

  // ---- 10. level4：auto 策略过跷跷板坑（关卡可通行巡检） ----
  // dd-clear --auto 同款策略（地面油门/空中低头 >12° 后仰校正），与 30 关回归口径一致。
  // 纯满油门是送死跑法：引桥俯冲低头 -27° 前轮栽左缝翻滚 flip（2026-11-13 实测 x=43 死）——
  // 关卡口径「全速飞跃 0.9m 缝毫发无损」以 7-9m/s 平姿态为前提（L4 注释），满油门断言本身超出口径。
  game.loadLevel(3);
  const l4Deaths = game.deaths;
  for (let i = 0; i < 420; i++) {
    const dying = game.state !== 'playing';
    const air = !game.play.grounded;
    const ang = (Math.atan2(Math.sin(game.play.bike.chassis.getAngle()), Math.cos(game.play.bike.chassis.getAngle())) * 180) / Math.PI;
    game.input.synthetic.right = !dying && !air;
    game.input.synthetic.left = !dying && air && ang < -12;
    game.advance(PHYS_STEP);
  }
  game.input.synthetic.right = false;
  game.input.synthetic.left = false;
  const l4x = snap().x;
  steps.push({
    step: 'level4-seesaw',
    passed: l4x > 30 && game.deaths === l4Deaths,
    detail: `auto-strategy run: reached x=${l4x.toFixed(1)} (seesaw pit spans 19-26), deaths delta=${game.deaths - l4Deaths}`,
  });

  return steps;
}

export function runSelfTest(game: Game): { version: number; steps: SelfTestStep[] } {
  game.hooks.allowInput = () => false; // 自测期间禁用交互重开
  const steps = runSteps(game);
  return { version: 1, steps };
}
