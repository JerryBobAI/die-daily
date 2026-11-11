/**
 * 发布前自测脚本(零依赖;母本 ship-html-game 技能目录,v1.2.0 2026-11-11)
 *
 * 仅适配 Vite 默认输出(dist/);其他构建工具自行改 distDir。
 * 复制到项目后,技能目录版本演进时 diff 同步本文件,不要让副本静默过期。
 *
 * 检查发布产物是否满足 itch.io / CrazyGames 硬性要求。
 * 阈值来源(2026-11-11 官方文档):
 *   - itch.io:解压总量 ≤500MB、单文件 ≤200MB、≤1000 文件、路径 ≤240 字符、根目录 index.html、相对路径
 *     https://itch.io/docs/creators/html5
 *   - CrazyGames:初始下载 ≤50MB(移动端首页资格 ≤20MB)、相对路径
 *     https://docs.crazygames.com/requirements/technical/
 *
 * 用法:
 *   npm run build && node scripts/check-publish.mjs        # 只做静态检查(有 FAIL 退出码 1)
 *   node scripts/check-publish.mjs --serve                 # 检查通过后起局域网服务,打印手机真机自测指引
 *
 * 输出:artifacts/publish-qa.json({ ok, passed, failed, checks }) + 控制台报告
 */
import { readFileSync, existsSync, readdirSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, sep, extname as extOf } from 'node:path';
import { networkInterfaces } from 'node:os';
import { createServer } from 'node:http';

const LIMITS = {
  initialMB: 50,      // CrazyGames 初始下载(整体积是其保守代理)
  mobileMB: 20,       // CrazyGames 移动端首页资格(资格线,超出仅警告)
  singleFileMB: 200,  // itch.io 单文件
  maxFiles: 1000,     // itch.io 文件数
  maxPathLen: 240,    // itch.io 文件名含路径长度
};
const SERVE_PORT = 4173; // 与项目端口约定冲突时在此改

const distDir = join(process.cwd(), 'dist');
const checks = [];
const add = (name, ok, detail, warnOnly = false) => {
  checks.push({ name, ok, warnOnly, detail });
  const mark = ok ? 'PASS' : warnOnly ? 'WARN' : 'FAIL';
  console.log(`  [${mark}] ${name}${detail ? ' — ' + detail : ''}`);
};

console.log('\n== 发布前自测(dist/)==\n');

if (!existsSync(distDir)) {
  console.error('dist/ 不存在,先运行 npm run build');
  process.exit(1);
}

// 1. index.html 在根目录(itch 硬性)
const indexPath = join(distDir, 'index.html');
add('根目录 index.html', existsSync(indexPath));

const indexHtml = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '';

// 2-6. 依赖 index.html 的检查(缺失时跳过,由检查 1 的 FAIL 兜底,不产误导性 PASS)
if (indexHtml) {
  // 相对路径(itch/CrazyGames 硬性:绝对路径 403/加载失败)
  const absRefs = [...indexHtml.matchAll(/(?:src|href)="\/(?!\/)[^"]*"/g)].map((m) => m[0]);
  add('index.html 相对路径', absRefs.length === 0,
    absRefs.length ? `发现绝对引用: ${absRefs.slice(0, 3).join(', ')}` : '双引号 src/href 无绝对路径(CSS/JS 另有专项检查)');

  // 外部资源必须 HTTPS(itch HTTPS 页面下 http:// 混合内容被浏览器直接封)
  const httpRefs = [...indexHtml.matchAll(/(?:src|href)="http:\/\/[^"]*"/g)].map((m) => m[0]);
  add('外部资源 HTTPS', httpRefs.length === 0,
    httpRefs.length ? `http:// 引用: ${httpRefs.slice(0, 3).join(', ')}` : undefined);

  // viewport-fit=cover(CrazyGames App 全屏 safe-area)
  add('viewport-fit=cover', /viewport-fit\s*=\s*cover/.test(indexHtml));

  // 英文化:lang 与 title(常见拒审项「缺英语」,SKILL Fix Map 同项)
  const langZh = /<html[^>]*\slang\s*=\s*["']?zh/i.test(indexHtml);
  const titleZh = /<title>[^<]*[一-鿿]/.test(indexHtml);
  add('index.html lang/title 英文化', !langZh && !titleZh,
    langZh ? 'html lang="zh" → 同步英文化' : titleZh ? '<title> 含中文 → 同步英文化' : undefined);

  // index.html 里以 / 结尾的资源引用(itch 返回 403 而非 404);恰好 "./" 是自链不算
  add('无目录式资源引用', !/(?:src|href)="(?!\.\/")[^"]*\/"/.test(indexHtml),
    undefined, true);
}

// 7. 遍历 dist:体积/数量/扩展名/路径长度(lstat 防符号链接成环,单文件失败跳过不炸全局)
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; } // build --watch 并发等竞态,跳过
    if (st.isDirectory()) walk(p);
    else files.push({ path: relative(distDir, p), size: st.size });
  }
};
walk(distDir);

const totalMB = files.reduce((s, f) => s + f.size, 0) / 1048576;
const biggest = files.reduce((a, b) => (b.size > a.size ? b : a), { path: '-', size: 0 });

add(`整体积 ≤${LIMITS.initialMB}MB(CrazyGames 初始下载;官方口径为首个 gameplayStart 前加载量,整体积是保守代理)`, totalMB <= LIMITS.initialMB, `${totalMB.toFixed(1)}MB`);
add(`整体积 ≤${LIMITS.mobileMB}MB(移动端首页资格)`, totalMB <= LIMITS.mobileMB,
  totalMB > LIMITS.mobileMB ? `${totalMB.toFixed(1)}MB 超资格线,移动端无首页推荐资格(不挡发布,按目标市场取舍)` : `${totalMB.toFixed(1)}MB`,
  true);
add(`单文件 ≤${LIMITS.singleFileMB}MB(itch)`, biggest.size <= LIMITS.singleFileMB * 1048576,
  `${biggest.path} ${(biggest.size / 1048576).toFixed(1)}MB`);
add(`文件数 ≤${LIMITS.maxFiles}(itch)`, files.length <= LIMITS.maxFiles, `${files.length} 个`);
add(`路径长度 ≤${LIMITS.maxPathLen}(itch)`, files.every((f) => f.path.length <= LIMITS.maxPathLen));

// 8. WAV 残留(带宽杀手;直接影响 20MB 资格线与弱网冷加载,转 OGG 见 SKILL Fix Map)
const wavs = files.filter((f) => extOf(f.path).toLowerCase() === '.wav');
add('无 WAV 残留(应全部 OGG)', wavs.length === 0,
  wavs.length ? `${wavs.map((f) => `${f.path}(${(f.size / 1048576).toFixed(1)}MB)`).join(', ')} — 影响 20MB 移动资格与冷加载;转 OGG 后记得同步改代码里的扩展名引用` : '全部音频已压缩格式',
  true);

// 9. 大小写冲突(Mac 本地正常、itch 大小写敏感 403 的经典坑)
const lowerMap = new Map();
let caseClash = null;
for (const f of files) {
  const k = f.path.toLowerCase();
  if (lowerMap.has(k)) { caseClash = `${lowerMap.get(k)} vs ${f.path}`; break; }
  lowerMap.set(k, f.path);
}
add('无仅大小写不同的同名文件', !caseClash, caseClash ?? undefined);

// 10. 文件名空格/中文(URL 需编码,建议清理)
const weirdNames = files.filter((f) => /[^\x21-\x7e]/.test(f.path));
add('文件名无空格/非 ASCII 字符', weirdNames.length === 0,
  weirdNames.length ? weirdNames.map((f) => f.path).slice(0, 3).join(', ') : undefined, true);

// 11. dot 文件(.DS_Store 等混进 ZIP 是 itch 白屏经典坑)
const dotFiles = files.filter((f) => /(^|\/)\./.test(f.path));
add('无 dot 文件(.DS_Store 等)', dotFiles.length === 0,
  dotFiles.length ? dotFiles.map((f) => f.path).slice(0, 3).join(', ') : undefined, true);

// 12. CSS/JS 内绝对路径引用(base:'./' 不修代码内字符串;itch 子目录托管 403,bead-string P0-3 实例)
const absInCode = [];
for (const f of files) {
  const ext = extOf(f.path).toLowerCase();
  if (ext !== '.css' && ext !== '.js') continue;
  let text;
  try { text = readFileSync(join(distDir, f.path), 'utf8'); } catch { continue; }
  const re = ext === '.css'
    ? /url\(\s*['"]?\/(?!\/)[^)'"\s]+|@import\s+['"]\/(?!\/)[^'"]+/g
    : /['"`]\/(?!\/)[\w\-./]+\.(?:png|jpe?g|gif|webp|svg|glb|gltf|hdr|mp3|ogg|wav|woff2?|json|wasm)\b/g;
  for (const m of text.matchAll(re)) absInCode.push(`${f.path}: ${m[0].slice(0, 60)}`);
}
add('CSS/JS 无绝对路径引用', absInCode.length === 0,
  absInCode.length ? `${absInCode.slice(0, 5).join('; ')}${absInCode.length > 5 ? ` 等 ${absInCode.length} 处` : ''}` : undefined);

// 13. JS 与 index.html 中文残留提示(英文化验收;zh 字符串表本身属预期内容,人工确认)
const cjkJs = files
  .filter((f) => extOf(f.path).toLowerCase() === '.js')
  .filter((f) => { try { return /[一-鿿]/.test(readFileSync(join(distDir, f.path), 'utf8')); } catch { return false; } });
const cjkHtml = indexHtml ? /[一-鿿]/.test(indexHtml) : false;
add('JS/页面无中文残留(英文化后)', cjkJs.length === 0 && !cjkHtml,
  cjkJs.length || cjkHtml ? `仍含中文: ${[...cjkJs.map((f) => f.path), ...(cjkHtml ? ['index.html'] : [])].join(', ')}(确认是否为预期内容文本)` : undefined, true);

// 14. 移动端长按防线(CrazyGames 硬性:移动端需 user-select:none;contextmenu 条件性)
//     静态只证明「存在」,生效断言见 platform-reqs.md「浏览器断言建议」
const codeText = files
  .filter((f) => /\.(js|css|html)$/i.test(f.path))
  .map((f) => { try { return readFileSync(join(distDir, f.path), 'utf8'); } catch { return ''; } })
  .join('\n');
const hasUserSelect = /user-select\s*:\s*none|userSelect\s*[=:]\s*['"]?none/i.test(codeText);
add('移动端 user-select:none(长按防选中/系统菜单)', hasUserSelect,
  hasUserSelect ? undefined : 'dist 内未见 user-select:none(CSS 或 JS 注入均可;建议连 -webkit-touch-callout:none 一起加)');
const hasCtx = /contextmenu/.test(codeText) && /preventDefault/.test(codeText);
add('右键/长按 contextmenu 处理', hasCtx,
  hasCtx ? undefined : 'JS 未见 contextmenu + preventDefault(有右键相机拖拽或移动端长按菜单场景时需要)', true);

// 汇总
const hardFailed = checks.filter((c) => !c.ok && !c.warnOnly);
const warnings = checks.filter((c) => !c.ok && c.warnOnly);
const ok = hardFailed.length === 0;

mkdirSync('artifacts', { recursive: true });
writeFileSync('artifacts/publish-qa.json', JSON.stringify({
  ok, passed: checks.filter((c) => c.ok).length,
  failed: hardFailed.length, warnings: warnings.length, checks,
}, null, 2));

console.log(`\n== 结果:${ok ? '✅ 静态检查通过' : `❌ ${hardFailed.length} 项未过`}(${warnings.length} 条警告)`);
console.log('   明细: artifacts/publish-qa.json\n');

// 汇总后:FAIL 直接非零退出(npm run build && check:publish 链、CI、AI 工具都靠退出码拦)
if (!ok) process.exit(1);

if (!process.argv.includes('--serve')) {
  console.log('提示:加 --serve 可起局域网服务,配合手机真机自测(清单见 platform-reqs.md「真机清单」)\n');
  process.exit(0);
}

// --serve:起局域网静态服务 + 手机真机指引(清单 8 项以 platform-reqs.md 为准,不在此重复)
const lanIPs = [];
for (const infos of Object.values(networkInterfaces()))
  for (const i of infos ?? [])
    if ((String(i.family) === 'IPv4' || i.family === 4) && !i.internal) lanIPs.push(i.address);

console.log('== 手机真机自测 ==');
console.log('  手机连同一 WiFi,浏览器访问:');
for (const ip of lanIPs) console.log(`     http://${ip}:${SERVE_PORT}`);
console.log('  清单 8 项:见 ship-html-game 技能 platform-reqs.md「真机清单」');
console.log('  更真实:itch.io 上传草稿(不点 Publish)测完整加载链路');
console.log('  注意:本服务仅供局域网烟囱测试(MIME 简化、无 Range),最终以 itch 草稿为准\n');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  try {
    let urlPath;
    try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { res.writeHead(400); return res.end('bad request'); } // 畸形请求不杀服务
    // 只服务 dist 内:resolve 折叠 ../ 后必须仍在 distDir 下(防 ..%2f 等遍历)
    const filePath = resolve(join(distDir, urlPath === '/' ? 'index.html' : urlPath));
    if (filePath !== distDir && !filePath.startsWith(distDir + sep)) {
      res.writeHead(403); return res.end('forbidden');
    }
    const body = readFileSync(filePath);
    res.writeHead(200, { 'content-type': MIME[extOf(filePath).toLowerCase()] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
server.on('error', (e) => {
  console.error(`静态服务起失败(${e.code ?? e.message});端口被占时:lsof -ti :${SERVE_PORT} | xargs kill`);
  process.exit(1);
});
server.listen(SERVE_PORT, () => {
  console.log(`静态服务已起: http://localhost:${SERVE_PORT}(Ctrl+C 停止)`);
});
