/**
 * P2-10 死法图鉴验收（LEVEL_SPEC P2-10 三条验收 + 全收集徽章）。
 * 自起 dist 静态服务（随机端口），headless Chromium 真输入驱动：
 *   A) 真死链路：?nosplash=1&level=16 全油门真死 spike ×5 → 入口出现、spike 卡解锁、
 *      其余卡锁定不剧透（??? + 占位注释）、图鉴计数 == localStorage 汇总
 *   B) 全收集徽章：构造档四类各 6 → 徽章亮、四卡全解锁、计数口径再验
 *   C) 无数据隐藏：清档 → 设置面板无 DEATHDEX 行
 *   D) 照片化：真死 ×5 落库压缩照 → 解锁卡 OVER 封面照、锁定卡不剧透、
 *      点解锁卡进相册（缩略图数==localStorage）、关相册回图鉴
 * 用法：node checks/dd-dex-verify.mjs [--keep]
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

/** 自起静态服务，返回 http server（随机端口） */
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

/** 打开设置面板 → 点 DEATHDEX OPEN → 等浮层出现。无入口（hasDexData=false）返回 false */
async function openDex() {
  await page.click('div[title="Settings"]');
  await page.waitForFunction(
    () => document.querySelector('div[title="Settings"]')?.nextElementSibling?.style.display === 'flex',
    null,
    { timeout: 5000 },
  );
  await page.waitForTimeout(120);
  // 入口「可见」才算有：无数据时行被 display:none 藏起，按钮 DOM 仍在（rect 全 0）
  const has = await page.evaluate(() => {
    const b = document.querySelector('[data-dex-entry]');
    return !!b && b.getBoundingClientRect().width > 0;
  });
  if (!has) return false;
  await page.click('[data-dex-entry]');
  await page.waitForFunction(
    () => document.querySelector('[data-dex]')?.style.display === 'flex',
    null,
    { timeout: 5000 },
  );
  return true;
}

/** 读图鉴浮层各卡状态（照片卡/SVG 卡 children 顺序不同，按 data-f 属性读） */
function readDex() {
  return page.evaluate(() => {
    const layer = document.querySelector('[data-dex]');
    if (!layer || layer.style.display !== 'flex') return { open: false };
    const badge = layer.querySelector('span[style*="border-radius"]');
    const cards = [...layer.querySelectorAll('[data-reason]')];
    const byReason = {};
    for (const c of cards) {
      byReason[c.dataset.reason] = {
        name: c.querySelector('[data-f="name"]')?.textContent ?? '',
        quip: c.querySelector('[data-f="quip"]')?.textContent ?? '',
        num: c.querySelector('[data-f="num"]')?.textContent ?? '',
        // 锁定卡 hint 在视觉区大字（不在 quip 位）——整卡文本含 hint 才算
        full: c.textContent ?? '',
        hasCover: c.querySelector('img[data-cover]') !== null, // 照片封面（解锁+有存照才有）
      };
    }
    return { open: true, badge: badge ? badge.textContent : '', byReason };
  });
}

// ===================== 验收执行 =====================
const keep = process.argv.includes('--keep');
const httpd = await serve();
const port = httpd.address().port;
const base = `http://127.0.0.1:${port}/index.html`;
const DEX_KEYS = ['spike', 'head', 'flip', 'fall', 'stunt'];

// ---------- 场景 A：真死链路（?nosplash=1&level=16 全油门每次死于刺，真 recordDeath） ----------
await page.goto(`${base}?nosplash=1&level=16`);
await page.waitForFunction(() => window.__dieDailyGame && window.__dieDailyGame.play, null, { timeout: 15000 });
await page.evaluate(() => {
  const g = window.__dieDailyGame;
  g.hooks.onUpdate = () => {
    const dying = g.state !== 'playing';
    const air = !g.play.grounded;
    const a = (Math.atan2(Math.sin(g.play.bike.chassis.getAngle()), Math.cos(g.play.bike.chassis.getAngle())) * 180) / Math.PI;
    // dd-clear --auto 同款策略：地面全油门，空中低头 >12° 后仰校正（L16 全油=飞越岛落远侧刺）
    g.input.synthetic.right = !dying && !air;
    g.input.synthetic.left = !dying && air && a < -12;
  };
});
// 轮询：死亡定格即重开（死亡卡冻结态没人点会卡住），直到累计 5 死
const t0 = Date.now();
for (;;) {
  const st = await page.evaluate(() => {
    const g = window.__dieDailyGame;
    return { deaths: g.deaths, frozen: g.state === 'dying' && g.freezePhysics };
  });
  if (st.deaths >= 5) break;
  if (st.frozen) await page.evaluate(() => window.__dieDailyGame.resetLevel());
  if (Date.now() - t0 > 120000) throw new Error('真死 5 次超时（L16 全油门策略失效？）');
  await page.waitForTimeout(300);
}
await page.evaluate(() => {
  window.__dieDailyGame.hooks.onUpdate = null; // 停全油门策略：否则 resetLevel 后车继续跑又死，死亡卡弹出藏齿轮收面板
  window.__dieDailyGame.input.synthetic.right = false;
});
// ---- 通关序列（审查盲区补验）：死满 5 次 → 通关 L16（dd-clear --release 同款松油正解）
// → recordClear 覆写记录后 deathsByReason 必须保留（否则图鉴累计清零、已解锁卡锁回） ----
await page.evaluate(() => {
  const g = window.__dieDailyGame;
  g.hooks.onUpdate = () => {
    const dying = g.state !== 'playing';
    g.input.synthetic.right = !dying && g.play.snapshot().x < 36.5; // 悬崖前松油滑行坠岛触旗
    g.input.synthetic.left = false;
  };
});
const tClear = Date.now();
for (;;) {
  const st = await page.evaluate(() => {
    const g = window.__dieDailyGame;
    return { state: g.state, frozen: g.state === 'dying' && g.freezePhysics };
  });
  if (st.state === 'summary') break;
  if (st.frozen) await page.evaluate(() => window.__dieDailyGame.resetLevel());
  if (Date.now() - tClear > 90000) throw new Error('L16 松油通关超时');
  await page.waitForTimeout(300);
}
await page.evaluate(() => window.__dieDailyGame.resetLevel()); // 回 playing 态恢复齿轮（死亡定格卡会藏齿轮）
await page.waitForFunction(() => window.__dieDailyGame.state === 'playing', null, { timeout: 5000 });
await page.waitForTimeout(300);

// localStorage 汇总（与 EXPORT DATA 同源同口径）——通关序列之后读取
const totals = await page.evaluate(() => {
  const data = JSON.parse(localStorage.getItem('diedaily-progress-v1') || '{}');
  const t = {};
  let attempts = 0;
  for (const k of Object.keys(data.levels || {})) {
    const dbr = data.levels[k].deathsByReason || {};
    for (const r of Object.keys(dbr)) t[r] = (t[r] ?? 0) + dbr[r];
    attempts += data.levels[k].attempts ?? 0;
  }
  return { deaths: t, attempts };
});
const dtot = totals.deaths;
// 解锁卡数字口径=相册照片数（里外一致，2026-11-13 用户裁决）；解锁判定仍是埋点历史
const shotsCnt = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('diedaily-shots-v1') || '{}');
  const t = {};
  for (const k of Object.keys(s)) t[k] = (s[k] || []).length;
  return t;
});
ok('A0 真死 spike>=5 且通关后保留（recordClear 覆写不清零）', (dtot.spike ?? 0) >= 5);
ok('A0b 通关后 attempts 保留（P1-5 埋点不被覆写清零）', totals.attempts >= 5);

const openedA = await openDex();
ok('A1 有数据→入口出现、浮层打开', openedA === true);
const dex = await readDex();
// 每卡状态与 localStorage 汇总逐一对照（解锁=名字+×n；锁定=???+占位+n/5 不剧透）
for (const r of DEX_KEYS) {
  const c = dex.byReason[r];
  const n = dtot[r] ?? 0;
  if (n >= 5) {
    ok(`A2 ${r} 解锁卡：非空名、数字==相册照片数（里外一致）`, !!c && c.name !== '' && c.num === `×${shotsCnt[r] ?? 0}`);
  } else {
    // 锁定卡 2026-11-13 用户三次反馈定稿：hint 大字在视觉区（不在 quip 位）、名/quip 位空、数字只在左下 n/5
    ok(`A2 ${r} 锁定卡：名/quip 位空、视觉区含 hint、n/5（不剧透）`, !!c && c.name === '' && c.quip === '' && c.full.includes('KEEP DYING TO UNLOCK') && c.num === `${n}/5`);
  }
}
await page.screenshot({ path: '/tmp/dd-dex-A.png' });

// ---------- 场景 D：图鉴照片化（封面照 = 最酷 OVER 图；相册二级页 = 点进去看所有图） ----------
// 场景 A 已真死 spike ×5（非 manual），压缩落库是异步 fire-and-forget——先等 shots 落齐
await page.waitForFunction(
  () => (JSON.parse(localStorage.getItem('diedaily-shots-v1') || '{}').spike || []).length >= 5,
  null,
  { timeout: 10000 },
).catch(() => {});
const spikeCover = dex.byReason.spike?.hasCover === true;
ok('D1 spike 解锁卡照片封面（img[data-cover]）', spikeCover);
ok('D1b 锁定卡不出现照片封面（不剧透）', DEX_KEYS.filter((r) => (dtot[r] ?? 0) < 5).every((r) => dex.byReason[r]?.hasCover === false));
await page.screenshot({ path: '/tmp/dd-dex-A-photo.png' });
await page.click('[data-reason="spike"]');
await page.waitForFunction(
  () => document.querySelector('[data-dex-album]')?.style.display === 'flex',
  null,
  { timeout: 3000 },
).catch(() => {});
const albumN = await page.evaluate(() => document.querySelectorAll('[data-dex-album] [data-shot]').length);
const storedN = await page.evaluate(
  () => (JSON.parse(localStorage.getItem('diedaily-shots-v1') || '{}').spike || []).length,
);
ok('D2 点解锁卡→相册浮层打开', albumN > 0);
ok('D3 相册缩略图数==localStorage 照片数', albumN === storedN && albumN >= 5);
await page.screenshot({ path: '/tmp/dd-dex-album.png' });
// D5/D6 原图查看层（相册开着时）：点缩略图 → 原图+SAVE 下载链接（2026-11-13 用户需求）
await page.click('[data-dex-album] [data-shot]');
await page.waitForFunction(
  () => document.querySelector('[data-dex-viewer]')?.style.display === 'flex',
  null,
  { timeout: 3000 },
).catch(() => {});
const saveHref = await page.evaluate(
  () => document.querySelector('[data-dex-viewer-save]')?.getAttribute('href') || '',
);
ok('D5 点缩略图→原图查看层打开、SAVE 链接为原图 dataURL', saveHref.startsWith('data:image/jpeg'));
await page.screenshot({ path: '/tmp/dd-dex-viewer.png' });
await page.click('[data-dex-viewer] div[title="Close"]');
const viewerClosed = await page.evaluate(
  () => document.querySelector('[data-dex-viewer]')?.style.display === 'none'
    && document.querySelector('[data-dex-album]')?.style.display === 'flex',
);
ok('D6 关原图回相册（相册保持打开）', viewerClosed);
await page.click('[data-dex-album-close]');
const albumClosed = await page.evaluate(
  () => document.querySelector('[data-dex-album]')?.style.display === 'none'
    && document.querySelector('[data-dex]')?.style.display === 'flex',
);
ok('D4 关相册回图鉴（图鉴保持打开）', albumClosed);

// ---------- 场景 B：全收集徽章（构造档：四类各 6 + 照片各 6——解锁卡数字已改相册口径） ----------
await page.evaluate(() => {
  localStorage.setItem('diedaily-progress-v1', JSON.stringify({
    levels: {
      '0': {
        cleared: true, bestDeaths: 2, bestTime: 12.3, zeroDone: false, parDone: false,
        attempts: 24, deathsByReason: { spike: 6, head: 6, flip: 6, fall: 6, stunt: 6 },
      },
    },
  }));
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = 560; c.height = 350;
    const g = c.getContext('2d');
    g.fillStyle = '#d9d9d9'; g.fillRect(0, 0, 560, 350);
    return c.toDataURL('image/jpeg', 0.5);
  };
  const shots = {};
  for (const k of ['spike', 'head', 'flip', 'fall', 'stunt']) {
    shots[k] = Array.from({ length: 6 }, () => ({ img: mk(), speed: 5, level: 1 }));
  }
  localStorage.setItem('diedaily-shots-v1', JSON.stringify(shots));
});
await page.goto(`${base}?nosplash=1&level=1`);
await page.waitForFunction(() => window.__dieDailyGame && window.__dieDailyGame.play, null, { timeout: 15000 });
const openedB = await openDex();
ok('B1 构造档→入口出现、浮层打开', openedB === true);
const dexB = await readDex();
ok('B2 徽章亮（ALL DEATHS COLLECTED）', dexB.badge === '★ ALL DEATHS COLLECTED ★');
ok('B3 五卡全解锁、计数×6==localStorage', DEX_KEYS.every((r) => dexB.byReason[r] && dexB.byReason[r].name !== '???' && dexB.byReason[r].num === '×6'));
await page.screenshot({ path: '/tmp/dd-dex-B.png' });

// ---------- 场景 C：无数据入口仍可见（2026-11-13 用户裁决常显：空档看不到入口则收集钩子对新玩家失效） ----------
await page.evaluate(() => localStorage.clear());
await page.goto(`${base}?nosplash=1&level=1`);
await page.waitForFunction(() => window.__dieDailyGame && window.__dieDailyGame.play, null, { timeout: 15000 });
const openedC = await openDex();
ok('C1 无数据→DEX 入口仍可见可开（常显裁决）', openedC === true);
const layerDisplay = await page.evaluate(() => document.querySelector('[data-dex]')?.style.display);
ok('C2 无数据→图鉴浮层正常打开', layerDisplay === 'flex');
const dexC = await readDex();
ok('C3 无数据→锁定卡不剧透（名位空，同 A2 口径）', DEX_KEYS.every((r) => dexC.byReason[r] && dexC.byReason[r].name === ''));
await page.screenshot({ path: '/tmp/dd-dex-C.png' });

console.log(`\n${fails === 0 ? 'ALL PASS' : `FAIL ×${fails}`}   截图: /tmp/dd-dex-A.png /tmp/dd-dex-A-photo.png /tmp/dd-dex-album.png /tmp/dd-dex-B.png /tmp/dd-dex-C.png`);
if (!keep) await browser.close();
httpd.close();
process.exit(fails === 0 ? 0 : 1);
