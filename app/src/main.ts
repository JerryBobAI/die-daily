/**
 * 入口。支持三类启动方式：
 *  - 直接打开：正常游玩
 *  - --screenshot（URL 参数 ?--screenshot=path.png 或 hash）：正常启动，
 *    按住油门展示行驶帧，约 120 帧后把画面 PNG 写入 window.__dieDailyScreenshotDataUrl
 *    并置 document.title = SCREENSHOT_READY（headless runner 读取后存盘退出）
 *  - --self-test（?--self-test=path.json）：脚本输入驱动核心循环，结果 JSON
 *    写入 window.__dieDailySelfTest，title = SELFTEST_READY
 */
import { Game } from './game';
import { runSelfTest, teleportBike } from './selftest';
import { LEVELS } from './levels';
import { Vec2 } from 'planck';

function readArg(name: string): string | null {
  const rawSearch = location.search.replace(/^\?/, '');
  const rawHash = location.hash.replace(/^#/, '');
  const sources = [
    new URLSearchParams(rawSearch),
    new URLSearchParams(rawHash),
    new URLSearchParams(rawHash.replace(/^--+/, '')),
  ];
  for (const p of sources) {
    const v = p.get(name) ?? p.get(`--${name}`) ?? p.get(`-${name}`);
    if (v !== null) return v === '' ? '1' : v;
  }
  return null;
}

function boot() {
  const shotArg = readArg('screenshot');
  const testArg = readArg('self-test') ?? readArg('selftest');
  const w = window as unknown as Record<string, unknown>;

  if (testArg !== null) {
    const game = new Game();
    w.__dieDailyGame = game;
    game
      .init(document.body, { manual: true })
      .then(() => {
        const result = runSelfTest(game);
        w.__dieDailySelfTest = result;
        w.__dieDailySelfTestDone = true;
        const allPass = result.steps.every((s) => s.passed);
        document.title = 'SELFTEST_READY';
        console.log(`[diedaily] self-test ${allPass ? 'ALL PASS' : 'FAIL'} ${JSON.stringify(result)}`);
      })
      .catch((e) => {
        document.title = 'SELFTEST_ERROR';
        console.error('[diedaily] self-test error', e);
      });
    return;
  }

  const game = new Game();
  w.__dieDailyGame = game;
  w.__dieDailyScreenshot = () => (game.app.canvas as HTMLCanvasElement).toDataURL('image/png');
  // P2-9 每日模式 v1：无巡检参数的启动=今日关（本地日期序号 % 关卡总数轮换）。
  // ?level=N / ?scene= / --screenshot= 巡检通道不受影响（回归基准走 ?level 全覆盖 30 关）
  const lvlArg = readArg('level');
  const sceneArg = readArg('scene');
  const daily = (() => {
    const d = new Date();
    return (d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate()) % LEVELS.length;
  })();
  game.init(document.body, { debug: readArg('debug') === '1', initialLevel: lvlArg === null && sceneArg === null && shotArg === null ? daily : undefined }).then(() => {
    console.log('[diedaily] ready');
    // 启动页入口：splash（index.html 内联）监听此事件把进度线换成 TAP TO RIDE
    window.dispatchEvent(new CustomEvent('diedaily:ready'));
    // 巡检参数：跳关 / 传送 / 定格场景（截图验收用，不影响正常游玩）
    if (lvlArg !== null && !sceneArg) {
      const idx = Math.max(1, Math.min(LEVELS.length, parseInt(lvlArg, 10) || 1)) - 1;
      game.loadLevel(idx);
    }
    if (sceneArg === 'death') {
      // 死亡瞬间定格：ragdoll 抛飞 + 红星爆闪 + vignette
      game.loadLevel(2);
      teleportBike(game, 30, -4.4, 0, -4);
      // 相机直接对准死亡现场（否则 lerp 半路画面不在死亡点）
      game.cam.x = 30;
      game.cam.y = -3.3;
      game.hooks.onUpdate = () => {
        if (game.state === 'dying' && game.timer > 0.12) game.freezePhysics = true;
      };
    } else if (sceneArg === 'clear') {
      // 通关定格 0.5 秒后的结算卡
      game.loadLevel(1);
      teleportBike(game, 69, 1.5, 0, 0);
      game.play.bike.chassis.setLinearVelocity(Vec2(9, 0));
      // 相机对准终点旗(否则 lerp 半路画面不在旗处)
      game.cam.x = 69;
      game.cam.y = 1.2;
    } else if (shotArg !== null) {
      let simT = 0;
      game.hooks.onUpdate = (dt) => {
        simT += dt;
        // 展示行驶状态：0.4s 起按住油门（悬挂压缩、轮辐转动）
        game.input.synthetic.right = simT > 0.4; // 持续油门:配合 --frames 抓中后段地形(起步段无素材价值)
      };
    }
    // 素材生产通道:?hint=0 只藏开局引导文案(商店截图用,保留顶栏 HUD 与死亡章);
    // ?hud=0 全藏 HUD/引导/死亡章(封面用,CrazyGames 封面禁标题以外文字,蕴含 hint=0)
    const hideAll = readArg('hud') === '0';
    if (readArg('hint') === '0' || hideAll) {
      const g = game as unknown as { hint: { destroy(o?: { children?: boolean }): void } | null };
      if (g.hint) g.hint.destroy({ children: true });
      g.hint = null;
    }
    if (hideAll) {
      game.ui.root.visible = false;
      const prevUpdate = game.hooks.onUpdate;
      game.hooks.onUpdate = (dt) => {
        prevUpdate?.(dt);
        game.fx.clearStamps();
      };
    }
    if (shotArg !== null) {
      game.hooks.onRender = (f) => {
        if (f >= (parseInt(readArg('frames') ?? '120', 10) || 120)) doScreenshot();
      };
    }
  });

  let shotDone = false;
  function doScreenshot() {
    if (shotDone) return;
    shotDone = true;
    const dataUrl = (game.app.canvas as HTMLCanvasElement).toDataURL('image/png');
    w.__dieDailyScreenshotDataUrl = dataUrl;
    w.__dieDailyScreenshotDone = true;
    document.title = 'SCREENSHOT_READY';
    console.log(`[diedaily] screenshot ready (${dataUrl.length} bytes base64)`);
  }
}

boot();
