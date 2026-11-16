// 局域网 HTTPS 静态服务：iOS 主屏 Web App 只有在 secure origin 下才把
// localStorage 当持久数据（HTTP 源的存储会被当可丢弃缓存驱逐）。证书见 certs/。
// 用法：node tools/serve-https.mjs [port]
import { createServer } from 'node:https';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// 根目录先取真实路径：后面所有包含性校验都拿规范路径比较，
// 否则 certs/ 或 .git 是符号链接时，前缀比较会被绕过。
// die-daily 是 vite 项目：伺服根是构建产物 app/dist；certs/ 在项目根（绝不进伺服根）。
const PROJECT_ROOT = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const ROOT = await realpath(join(PROJECT_ROOT, 'app', 'dist'));
const CERTS_DIR = join(PROJECT_ROOT, 'certs');
const PORT = Number(process.argv[2] || 8843);
const CERT = join(CERTS_DIR, 'server.pem');
const KEY = join(CERTS_DIR, 'server-key.pem');
const CA_PEM = join(CERTS_DIR, 'ca.pem');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
};

const server = createServer({
  cert: await readFile(CERT),
  key: await readFile(KEY),
}, async (req, res) => {
  try {
    const url = new URL(req.url, 'https://local');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    // 只给 iPhone 装根证书留一个公钥下载口；certs/ 里的 server-key.pem 和
    // ca-key.pem 绝不能通过静态服务出去。点开头的路径（.git / .claude）也一并拒绝。
    if (pathname === '/ca.crt') {
      const pem = await readFile(CA_PEM);
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': pem.length });
      res.end(pem);
      return;
    }
    // macOS 文件系统大小写不敏感：.GIT / .CLAUDE 也要按点开头拦。
    if (pathname.toLowerCase().split('/').some((seg) => seg.startsWith('.'))) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const file = normalize(join(ROOT, pathname));
    if (file !== ROOT && !file.startsWith(ROOT + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    // 规范路径再校验一次：符号链接可能把 file 指到根目录外或 certs/ 里。
    let realFile;
    try { realFile = await realpath(file); } catch { res.writeHead(404).end('not found'); return; }
    if (realFile !== ROOT && !realFile.startsWith(ROOT + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    if (realFile === CERTS_DIR || realFile.startsWith(CERTS_DIR + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const st = await stat(realFile);
    if (!st.isFile()) { res.writeHead(404).end('not found'); return; }
    const type = MIME[extname(realFile).toLowerCase()] || 'application/octet-stream';
    const head = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'Last-Modified': st.mtime.toUTCString(),
    };
    const range = req.headers.range;
    if (range && /^bytes=/.test(range)) {
      const [s, e] = range.replace(/^bytes=/, '').split('-');
      const start = s ? Number(s) : 0;
      const end = e ? Math.min(Number(e), st.size - 1) : st.size - 1;
      if (!Number.isFinite(start) || start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
        return;
      }
      res.writeHead(206, {
        ...head,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Content-Length': end - start + 1,
      });
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(realFile, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(realFile).pipe(res);
  } catch (e) {
    if (e?.code === 'ENOENT') res.writeHead(404).end('not found');
    else { console.error(e); res.writeHead(500).end('server error'); }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTPS on https://0.0.0.0:${PORT}  root=${ROOT}`);
});
