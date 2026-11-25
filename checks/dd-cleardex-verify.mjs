/**
 * 通关图鉴验收（cleardex：惊险通关瞬间收藏，2026-11-13 用户需求）。
 * 自起 dist 静态服务（随机端口），headless Chromium L1（平地无刺旗 x=52）构造碰旗：
 *   A) 四类姿态 ×3 次构造通关（teleport 摆位+设速）→ 埋点累计、入口出现、四卡解锁、
 *      照片封面落库（clearShot 压缩异步）、相册开关链路
 *   B) 无数据隐藏：清档 → 设置面板无 CLEARDEX 行
 * 四类判定口径（cleardex.ts）：
 *   flying    腾空过旗（离旗点 0.8m+）
 *   headfirst 低头 >50° 过旗
 *   wheelie   翘头 >40° 过旗
 *   upside    |angle|>120° 翻着过旗（超 flip 判死线的「快 OVER 还过了」）
 * 用法：node checks/dd-cleardex-verify.mjs [--keep]
 * 前置：npm run build
 * 依赖：playwright（本机走 annas-garden node_modules 绝对路径，同 dd-clear.mjs）
 */
import { chromium } from 'file:///Users/baoxiehao/Jerry/annas-garden/node_modules/playwright/index.mjs';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const DIST = join(import.meta.dirname, '..', 'app/dist');
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
};

function serve() {
  const httpd = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const p = join(DIST, path === '/' ? 'index.html' : path);
    if (!p.startsWith(DIST) || !existsSync(p) || !statSync(p).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(readFileSync(p));
  });
  return new Promise((resolve) => httpd.listen(0, '127.0.0.1', () => resolve(httpd)));
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal'] });
// 视口必须横屏：竖屏会触发横屏守卫层（orientation.ts，z-index 60 全屏盖住齿轮）
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });

let fails = 0;
const ok = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) fails += 1;
};

/** 构造碰旗一次：teleport 摆位+设速（selftest.teleportBike 同款轮子对齐防悬挂拉扯），
 *  真渲染循环跑物理。返回 'clear' | 'died'（died 由调用方重试）。 */
async function runOnce(cfg) {
  await page.evaluate((c) => {
    const g = window.__dieDailyGame;
    g.resetLevel();
    const b = g.play.bike;
    // planck API 鸭子类型接受 plain {x,y}（selftest 同款变换，planck 不做 instanceof 检查）
    b.chassis.setTransform({ x: c.x, y: c.y }, c.a);
    b.chassis.setLinearVelocity({ x: c.vx, y: c.vy });
    b.chassis.setAwake(true);
    const cos = Math.cos(c.a);
    const sin = Math.sin(c.a);
    const local = (lx, ly) => ({ x: c.x + lx * cos - ly * sin, y: c.y + lx * sin + ly * cos });
    b.rearWheel.setTransform(local(-0.62, -0.3), b.rearWheel.getAngle());
    b.frontWheel.setTransform(local(0.62, -0.3), b.frontWheel.getAngle());
    for (const w of [b.rearWheel, b.frontWheel]) {
      w.setLinearVelocity({ x: c.vx, y: c.vy });
      w.setAwake(true);
    }
  }, cfg);
  const t0 = Date.now();
  for (;;) {
    const st = await page.evaluate(() => window.__dieDailyGame.state);
    if (st === 'summary') return 'clear';
    if (st === 'dying') {
      await page.evaluate(() => window.__dieDailyGame.resetLevel());
      return 'died';
    }
    if (Date.now() - t0 > 8000) throw new Error(`构造碰旗超时（${JSON.stringify(cfg)}）`);
    await page.waitForTimeout(80);
  }
}

// 四类构造姿态（L1 平地旗 x=52 y=0）：碰旗距离/速度按「碰旗前姿态来不及变」设计
const POSES = {
  flying: { x: 50, y: 1.5, a: 0, vx: 8, vy: -1 }, // 腾空下落碰旗
  headfirst: { x: 51.3, y: 0.5, a: (-60 * Math.PI) / 180, vx: 6, vy: 0 }, // 低头俯冲
  wheelie: { x: 51.3, y: 0.5, a: (50 * Math.PI) / 180, vx: 6, vy: 0 }, // 翘头滑行
  upside: { x: 51.3, y: 0.55, a: (135 * Math.PI) / 180, vx: 5, vy: 0 }, // 翻着滑（0.1s 内碰旗，flip 计时不满不死）
};
// hop（同按跳跃过旗）真驱动构造；spin（累计整圈过旗）驱动不可靠（需转一圈还活着落地），埋点+照片配套注入
const CLEAR_KEYS = [...Object.keys(POSES), 'hop', 'spin'];

// ===================== 验收执行 =====================
const keep = process.argv.includes('--keep');
const httpd = await serve();
const port = httpd.address().port;
const base = `http://127.0.0.1:${port}/index.html`;

await page.goto(`${base}?nosplash=1&level=1`);
await page.waitForFunction(() => window.__dieDailyGame && window.__dieDailyGame.play, null, { timeout: 15000 });

// ---------- 场景 A：四类 ×3 构造通关 ----------
// 四瞬时姿态类走 teleport 通用驱动；hop/spin 是历程量（用过跳跃/累计整圈），循环后各自构造
for (const key of Object.keys(POSES)) {
  let done = 0;
  let tries = 0;
  while (done < 3 && tries < 8) {
    tries += 1;
    const r = await runOnce(POSES[key]);
    if (r === 'clear') done += 1;
  }
  const st = await page.evaluate(() => window.__dieDailyGame.state);
  if (st !== 'playing') await page.evaluate(() => window.__dieDailyGame.resetLevel());
  console.log(`  [drive] ${key}: clear ×${done} / tries ${tries}`);
  ok(`A0 ${key} 构造通关 ×3`, done >= 3);
}

// hop ×3：旗前平地带速落地 → synthetic 同按跳（usedHop+腾空）→ 空中碰旗（vx10 下 0.7s 处 y≈0.7m 空中过旗）
async function runHop() {
  await page.evaluate(() => {
    const g = window.__dieDailyGame;
    g.resetLevel();
    const b = g.play.bike;
    b.chassis.setTransform({ x: 45, y: 0.55 }, 0);
    b.chassis.setLinearVelocity({ x: 10, y: 0 });
    b.chassis.setAwake(true);
    const local = (lx, ly) => ({ x: 45 + lx, y: 0.55 + ly });
    b.rearWheel.setTransform(local(-0.62, -0.3), b.rearWheel.getAngle());
    b.frontWheel.setTransform(local(0.62, -0.3), b.frontWheel.getAngle());
    for (const w of [b.rearWheel, b.frontWheel]) { w.setLinearVelocity({ x: 10, y: 0 }); w.setAwake(true); }
  });
  await page.waitForTimeout(160); // 贴地建立接触（grounded）再同按才触发跳
  await page.evaluate(() => { const i = window.__dieDailyGame.input; i.synthetic.left = i.synthetic.right = true; });
  await page.waitForTimeout(120);
  await page.evaluate(() => { const i = window.__dieDailyGame.input; i.synthetic.left = i.synthetic.right = false; });
  const t0 = Date.now();
  for (;;) {
    const st = await page.evaluate(() => window.__dieDailyGame.state);
    if (st === 'summary') return 'clear';
    if (st === 'dying') {
      await page.evaluate(() => window.__dieDailyGame.resetLevel());
      return 'died';
    }
    if (Date.now() - t0 > 8000) throw new Error('构造 hop 通关超时');
    await page.waitForTimeout(80);
  }
}
{
  let done = 0, tries = 0;
  while (done < 3 && tries < 10) {
    tries += 1;
    if (await runHop() === 'clear') done += 1;
    const st = await page.evaluate(() => window.__dieDailyGame.state);
    if (st !== 'playing') await page.evaluate(() => window.__dieDailyGame.resetLevel());
  }
  console.log(`  [drive] hop: clear ×${done} / tries ${tries}`);
  ok('A0 hop 构造通关 ×3', done >= 3);
}

// spin ×3：注入埋点 + 配套照片（解锁卡照片封面断言口径同真通关；recordClearTypes/clearShots 同构）
await page.evaluate(() => {
  const prog = JSON.parse(localStorage.getItem('diedaily-progress-v1') || '{}');
  prog.levels = prog.levels || {};
  const lv = prog.levels['0'] = prog.levels['0'] || {};
  lv.clearTypes = lv.clearTypes || {};
  lv.clearTypes.spin = (lv.clearTypes.spin || 0) + 3;
  localStorage.setItem('diedaily-progress-v1', JSON.stringify(prog));
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = 560; c.height = 350;
    const g = c.getContext('2d');
    g.fillStyle = '#d9d9d9'; g.fillRect(0, 0, 560, 350);
    return c.toDataURL('image/jpeg', 0.5);
  };
  const shots = JSON.parse(localStorage.getItem('diedaily-clearshots-v1') || '{}');
  shots.spin = Array.from({ length: 3 }, () => ({ img: mk(), speed: 6, level: 1 }));
  localStorage.setItem('diedaily-clearshots-v1', JSON.stringify(shots));
});
// 注入落库核对（原恒真断言改真断言，2026-11-14 审查）：埋点≥3 且照片数==3
const spinStored = await page.evaluate(() => ({
  ct: JSON.parse(localStorage.getItem('diedaily-progress-v1') || '{}').levels?.['0']?.clearTypes?.spin ?? 0,
  shots: (JSON.parse(localStorage.getItem('diedaily-clearshots-v1') || '{}').spin ?? []).length,
}));
ok(`A0 spin 注入埋点+照片 ×3 落库核对（ct=${spinStored.ct} shots=${spinStored.shots}）`, spinStored.ct >= 3 && spinStored.shots === 3);

// 埋点与照片落库核对（照片压缩异步 fire-and-forget，等齐五类真通关）
await page.waitForFunction(
  () => {
    const s = JSON.parse(localStorage.getItem('diedaily-clearshots-v1') || '{}');
    return ['flying', 'headfirst', 'wheelie', 'upside', 'hop'].every((k) => (s[k] || []).length >= 3);
  },
  null,
  { timeout: 10000 },
).catch(() => {});
const stored = await page.evaluate(() => {
  const data = JSON.parse(localStorage.getItem('diedaily-progress-v1') || '{}');
  const t = {};
  for (const k of Object.keys(data.levels || {})) {
    const ct = data.levels[k].clearTypes || {};
    for (const r of Object.keys(ct)) t[r] = (t[r] ?? 0) + ct[r];
  }
  return t;
});
ok('A0b 埋点 clearTypes 六类各>=3', CLEAR_KEYS.every((k) => (stored[k] ?? 0) >= 3));

// ---------- A 场景 UI：入口 → 浮层 → 四卡解锁 + 照片封面 ----------
await page.click('div[title="Settings"]');
await page.waitForFunction(
  () => document.querySelector('div[title="Settings"]')?.nextElementSibling?.style.display === 'flex',
  null,
  { timeout: 5000 },
);
await page.waitForTimeout(120);
// 单入口两 tab（2026-11-13 用户裁决）：点 DEATHDEX 行 → 切 CLEAR DEX tab
await page.click('[data-dex-entry]');
await page.waitForFunction(
  () => document.querySelector('[data-dex]')?.style.display === 'flex',
  null,
  { timeout: 5000 },
);
await page.click('[data-tab="clear"]');
await page.waitForTimeout(150);
ok('A1 图鉴入口出现、切 CLEAR DEX tab 打开', true);
const readCards = () =>
  page.evaluate(() => {
    const layer = document.querySelector('[data-dex]');
    const cards = [...layer.querySelectorAll('[data-reason]')];
    const out = {};
    for (const c of cards) {
      out[c.dataset.reason] = {
        name: c.querySelector('[data-f="name"]')?.textContent ?? '',
        num: c.querySelector('[data-f="num"]')?.textContent ?? '',
        hasCover: c.querySelector('img[data-cover]') !== null,
      };
    }
    return out;
  });
const cards = await readCards();
// 对账式断言：hop 通关高度偶超 0.8m 会叠加命中 flying（一照多册是设计），计数不写死 ×3
for (const k of CLEAR_KEYS) {
  ok(`A2 ${k} 解锁卡：名字、×n==localStorage(>=3)、照片封面`, cards[k] && cards[k].name !== '???' && cards[k].num === `×${stored[k]}` && (stored[k] ?? 0) >= 3 && cards[k].hasCover);
}
await page.screenshot({ path: '/tmp/dd-cleardex-A.png' });

// 相册链路：点 flying 卡 → 相册（数量==localStorage）→ 关回图鉴
await page.click('[data-reason="flying"]');
await page.waitForFunction(
  () => document.querySelector('[data-dex-album]')?.style.display === 'flex',
  null,
  { timeout: 3000 },
).catch(() => {});
const albumN = await page.evaluate(() => document.querySelectorAll('[data-dex-album] [data-shot]').length);
const flyingN = await page.evaluate(
  () => (JSON.parse(localStorage.getItem('diedaily-clearshots-v1') || '{}').flying || []).length,
);
ok('A3 点解锁卡→相册打开、缩略图数==localStorage', albumN > 0 && albumN === flyingN);
await page.screenshot({ path: '/tmp/dd-cleardex-album.png' });
await page.click('[data-dex-album-close]');
const albumClosed = await page.evaluate(
  () => document.querySelector('[data-dex-album]')?.style.display === 'none'
    && document.querySelector('[data-dex]')?.style.display === 'flex',
);
ok('A4 关相册回图鉴（图鉴保持打开）', albumClosed);

// ---------- 场景 B：无数据入口仍可见（2026-11-13 用户裁决常显：收集钩子对新玩家生效） ----------
await page.evaluate(() => localStorage.clear());
await page.goto(`${base}?nosplash=1&level=1`);
await page.waitForFunction(() => window.__dieDailyGame && window.__dieDailyGame.play, null, { timeout: 15000 });
await page.click('div[title="Settings"]');
await page.waitForFunction(
  () => document.querySelector('div[title="Settings"]')?.nextElementSibling?.style.display === 'flex',
  null,
  { timeout: 5000 },
);
await page.waitForTimeout(120);
const hasEntry = await page.evaluate(() => {
  const b = document.querySelector('[data-dex-entry]');
  return !!b && b.getBoundingClientRect().width > 0;
});
ok('B1 无数据→图鉴入口仍可见（常显裁决：收集钩子对新玩家生效）', hasEntry === true);
await page.screenshot({ path: '/tmp/dd-cleardex-B.png' });

console.log(`\n${fails === 0 ? 'ALL PASS' : `FAIL ×${fails}`}   截图: /tmp/dd-cleardex-A.png /tmp/dd-cleardex-album.png /tmp/dd-cleardex-B.png`);
if (!keep) await browser.close();
httpd.close();
process.exit(fails === 0 ? 0 : 1);
