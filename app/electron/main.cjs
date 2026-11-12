/**
 * Electron 验收壳：把 dist 单页作为「程序」启动（游戏本体是纯 web 页面，
 * 浏览器打开 dist/index.html 同样可玩）。
 *
 * Craft Anything 以 `electron app/ --screenshot <file.png>` 启动：
 *   - 内置临时静态服务器加载 dist（file:// 会拦 ES module）
 *   - 等页面把 PNG dataURL 写入 window.__dieDailyScreenshotDataUrl（约 120 帧后）
 *   - 落盘 PNG，退出
 * `--self-test <file.json>` 同理走 window.__dieDailySelfTest 通道。
 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const p = path.join(DIST, urlPath === '/' ? 'index.html' : urlPath);
  fs.readFile(p, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

// 本机 macOS 上走 Metal 真 GPU，避免软渲染误判画面
app.commandLine.appendSwitch('use-angle', 'metal');

function readArg(argv, name) {
  const i = argv.indexOf(name);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const prefix = name + '=';
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

app.whenReady().then(async () => {
  server.listen(0, '127.0.0.1', async () => {
    const port = server.address().port;
    const argv = process.argv;
    const shotPath = readArg(argv, '--screenshot');
    const testPath = readArg(argv, '--self-test');
    const sceneArg = readArg(argv, '--scene');
    const hudArg = readArg(argv, '--hud');
    const hintArg = readArg(argv, '--hint');
    const lvlArg = readArg(argv, '--level');
    const framesArg = readArg(argv, '--frames');
    let q = '';
    if (testPath) q = `--self-test=${encodeURIComponent(testPath)}`;
    else if (shotPath)
      q = `--screenshot=${encodeURIComponent(shotPath)}${sceneArg ? `&scene=${encodeURIComponent(sceneArg)}` : ''}${hudArg ? `&hud=${encodeURIComponent(hudArg)}` : ''}${hintArg ? `&hint=${encodeURIComponent(hintArg)}` : ''}${lvlArg ? `&level=${encodeURIComponent(lvlArg)}` : ''}${framesArg ? `&frames=${encodeURIComponent(framesArg)}` : ''}`;

    const win = new BrowserWindow({
      width: 1280,
      height: 720,
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    await win.loadURL(`http://127.0.0.1:${port}/index.html?${q}`);

    const key = testPath ? '__dieDailySelfTestDone' : '__dieDailyScreenshotDone';
    const t0 = Date.now();
    let done = false;
    while (Date.now() - t0 < 45000) {
      done = await win.webContents.executeJavaScript(`window.${key} === true`).catch(() => false);
      if (done) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    if (testPath) {
      const json = await win.webContents
        .executeJavaScript('window.__dieDailySelfTest ? JSON.stringify(window.__dieDailySelfTest) : null')
        .catch(() => null);
      if (json) {
        fs.writeFileSync(testPath, json);
        console.log('[diedaily] self-test written:', testPath);
      } else {
        console.error('[diedaily] self-test produced no result');
        app.exitCode = 1;
      }
    } else if (shotPath) {
      const dataUrl = await win.webContents
        .executeJavaScript('window.__dieDailyScreenshotDataUrl || null')
        .catch(() => null);
      if (dataUrl) {
        fs.writeFileSync(shotPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
        console.log('[diedaily] screenshot written:', shotPath);
      } else {
        console.error('[diedaily] screenshot produced no image');
        app.exitCode = 1;
      }
    }
    app.exit(0);
  });
});
