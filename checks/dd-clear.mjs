/**
 * 逐关通关验证：URL ?level=N 直跑，全油门（可叠加时间轴动作序列），
 * dying 自动重开，deaths 上限 25 / 60s 超时判失败。
 * 用法：node checks/dd-clear.mjs <level> [--auto | --release | --plan "t1:action,t2:action..."]
 *   --auto    全油门策略（地面油门/空中姿态校正）
 *   --release 松油策略（L16 决策关正解：地面全油门，x 过 32.3 岸坡即松油滑行）
 * 前置：npm run build 后起静态服务 serve app/dist 于 8765 端口（批量回归见 checks/dd-regress-all.sh）
 * 依赖：playwright（本机走 annas-garden node_modules 绝对路径 import，见下）
 */
import { chromium } from 'file:///Users/baoxiehao/Jerry/annas-garden/node_modules/playwright/index.mjs';

const level = parseInt(process.argv[2] || '1', 10);
const planIdx = process.argv.indexOf('--plan');
const plan = planIdx > -1 ? process.argv[planIdx + 1] : process.argv.includes('--auto') ? '__auto' : process.argv.includes('--release') ? '__release' : '';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 2 });
const BASE = process.env.DD_BASE_URL || 'http://localhost:8765';
await page.goto(`${BASE}/index.html?level=${level}`);
await page.waitForFunction(() => window.__dieDailyGame && window.__dieDailyGame.play, null, { timeout: 15000 });

// 时间轴动作：真开始后按 levelTime 触发（每帧检查）；--auto=策略驱动（地面油门/空中姿态校正）
await page.evaluate((planStr) => {
  const g = window.__dieDailyGame;
  const auto = planStr === '__auto';
  const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const acts = auto || planStr === '__release'
    ? []
    : planStr
      ? planStr.split(',').map((s) => {
          const [t, a] = s.trim().split(':');
          return { t: parseFloat(t), on: a[0] === 'o' && a[1] === 'n', key: a.includes('L') ? 'left' : 'right' };
        })
      : [];
  window.__acts = acts; // 挂 window：resetLevel 重试时重置 done，让 plan 对每一命生效（否则重试=裸滑行，数据全脏）
  g.hooks.onUpdate = () => {
    const t = g.levelTime;
    if (auto || planStr === '__release') {
      const air = !g.play.grounded;
      const a = (norm(g.play.bike.chassis.getAngle()) * 180) / Math.PI;
      const dying = g.state !== 'playing';
      // 玩法策略：地面全油门；空中松油门，低头超 12° 点刹后仰校正（AIR_LEAN 方向：left=抬头）
      // __release（L16 松油决策正解）：悬崖（x=42）前 5.5m 即永久松油——滑行衰减，
      // 从悬崖低速坠到坑中安全岛触旗；全油则会飞越岛落远侧刺。
      // 油门只看位置不看 grounded（板坠瞬间轮瞬时离地会把油门切没→桥上失速爬行）。
      // release 模式不用 left 修正（平抛坠落无需姿态校正；空中 left 疑似桥面爬行诱因）
      const cap = planStr === '__release' ? g.play.snapshot().x < 36.5 : !air;
      g.input.synthetic.right = !dying && cap;
      g.input.synthetic.left = !dying && !planStr && air && a < -12;
      if (planStr === '__release') g.input.synthetic.left = false;
      return;
    }
    for (const a of acts) {
      if (!a.done && t >= a.t) {
        g.input.synthetic[a.key] = a.on;
        a.done = true;
      }
    }
  };
  if (!auto) g.input.synthetic.right = true;
}, plan);

const t0 = Date.now();
let result = null;
const deathLog = [];
while (Date.now() - t0 < 60000) {
  const st = await page.evaluate(() => {
    const g = window.__dieDailyGame;
    return {
      state: g.state,
      frozen: g.freezePhysics,
      deaths: g.deaths,
      time: Math.round(g.levelTime * 10) / 10,
      x: Math.round(g.play.snapshot().x * 10) / 10,
      y: Math.round(g.play.snapshot().y * 10) / 10,
      reason: g.lastDeath ? g.lastDeath.reason : null,
      dx: g.lastDeath ? Math.round(g.lastDeath.point.x * 10) / 10 : null,
    };
  });
  if (st.reason && (deathLog.length === 0 || deathLog[deathLog.length - 1].n !== st.deaths)) {
    deathLog.push({ n: st.deaths, reason: st.reason, x: st.dx, at: st.time });
  }
  if (st.state === 'summary') {
    result = { ok: true, ...st };
    break;
  }
  if (st.state === 'dying' && st.frozen) {
    await page.evaluate(() => {
      window.__dieDailyGame.resetLevel();
      (window.__acts || []).forEach((a) => { a.done = false; }); // plan 时间轴重放（修：重试后 done 残留=plan 失效）
    });
    if (st.deaths >= 25) break;
  }
  await page.waitForTimeout(250);
}
if (!result) {
  result = { ok: false, ...(await page.evaluate(() => {
    const g = window.__dieDailyGame;
    return { state: g.state, deaths: g.deaths, x: Math.round(g.play.snapshot().x * 10) / 10, y: Math.round(g.play.snapshot().y * 10) / 10 };
  })) };
}
const shot = `/tmp/dd-clear-L${level}.png`;
await page.screenshot({ path: shot });
console.log(JSON.stringify({ level, ...result, deaths: deathLog.length, deathLog, shot }, null, 1));
await browser.close();
