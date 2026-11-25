#!/usr/bin/env node
// app/scripts/pack-crazygames.mjs — CrazyGames 提交包(从 app/dist 打 zip)
// 用法: npm run build && node scripts/pack-crazygames.mjs
// 产物: app/game.zip(提交惯例位,覆盖)+ ../publish-assets/crazygames/game.zip(素材中心归档)
// 前置: check-publish.mjs 预检(中文残留 WARN 已核实=纯注释,玩家可见文本零中文)
import { execSync } from 'node:child_process';
import { mkdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const app = dirname(dirname(fileURLToPath(import.meta.url)));   // app/
const dist = join(app, 'dist');
const outApp = join(app, 'game.zip');
const archiveDir = join(app, '..', 'publish-assets', 'crazygames');

if (!existsSync(join(dist, 'index.html'))) { console.error('dist/index.html 不存在,先 npm run build'); process.exit(1); }
for (const out of [outApp, join(archiveDir, 'game.zip')]) if (existsSync(out)) rmSync(out);

mkdirSync(archiveDir, { recursive: true });
execSync(`cd '${dist}' && zip -r -q '${outApp}' .`, { shell: '/bin/zsh' });
execSync(`cp '${outApp}' '${join(archiveDir, 'game.zip')}'`);
const kb = (statSync(outApp).size / 1024).toFixed(0);
const files = parseInt(execSync(`unzip -l '${outApp}' | tail -1`).toString().trim().split(/\s+/)[1], 10);
console.log(`app/game.zip + publish-assets/crazygames/game.zip  (${kb} KB, ${files} files)`);
