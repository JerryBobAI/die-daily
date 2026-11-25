# CrazyGames 发布材料归总 — DieDaily

2026-11-25 首次提交趟通 · 发布管线权威 = `~/Skills/ship-html-game/`(SKILL.md + platform-reqs.md,**不要凭记忆答平台要求,查它**);本档是 DieDaily 实例化归总,重发布/被拒重提前先过一遍。

## 1. 材料清单(本目录)

| 文件 | 规格 | 用途 | 何时重做 |
|---|---|---|---|
| `cover-1920x1080.png` | 横版封面 | Cover images × 3 | 主视觉/玩法大改时(`make_covers.py` 管线) |
| `cover-800x1200.png` | 竖版封面 | 同上 | 同上 |
| `cover-800x800.png` | 方形封面 | 同上 | 同上 |
| `preview-landscape.mp4` | 1920×1080 / 17.2s / h264+bgm | Landscape video | 玩法/结算 UI 变化后重录 |
| `preview-portrait.mp4` | 800×1200 白底 pad / 同上 | Portrait video | 同上 |
| `game.zip` | 463KB / 17 文件 | 游戏文件上传区(拖 dist 内容,**平台不收 zip**,此处仅本地存档) | **每次发版必重出** |

**重出 zip**:`cd app && npm run build && node scripts/check-publish.mjs && node scripts/pack-crazygames.mjs`(check 10 PASS 才打包;中文残留 WARN=纯注释已核实,永久豁免)。

**重录预览视频**(玩法变化时):`/tmp/dd-record-preview.mjs` 口径——headless `?level=4&nosplash=1` + `__dieDailyGame.hooks.onUpdate` synthetic 输入(自杀段:地面全油/空中持续抬头→HEAD DRAG ragdoll;重试段:--auto 全油门过旗),playwright recordVideo 1280×720 dsf2 → ffmpeg 剪 17.2s + bgm loop 混音,竖版 `pad=800:1200:white`。脚本未入库,重建照此口径。

## 2. 提交表单答案快照(重提直接抄)

- **Category**: Physics(下拉无则 Driving → Action)
- **Tags**(词库下拉,不满 5 个没关系,admin managed): physics / bike / stickman / ragdoll / hardcore 优先
- **Description / Controls**: 见 `../metadata.md`(English text only, no HTML)
- **Which tools**: PixiJS(+TypeScript/Vite 若在列)
- **Save progress**: Yes, using LocalStorage(实证 `app/src/progress.ts` `diedaily-progress-v1`;iframe 里 Safari 会丢进度,SDK Data Module 挂 Full Launch)
- **Game options**: mobile ✅ / multiplayer ❌ / SDK muting ❌(未接 SDK 全不勾)
- **Upload files**: 上传区**不收 archive**,进 `app/dist` 全选拖入(index.html 必须在根)
- **Before you submit 六项**: 前 4 项有实证可勾;「别人玩过」需真人测试;版权项 BGM(`app/src/assets/bgm.mp3`)来源需确认
- **QA checklist**: 全 Yes;T&C/Privacy = **N/A**(不收集任何个人数据);Mobile 项先 Show QR 真机扫码测再勾

## 3. 流程位置与挂账

- 2026-11-25 已走完:Upload → QA 预览(内部试玩 8.0/5 票)→ Details → 待 Submit
- **审核时长预期**(官方无 SLA,人工审,社区实测):审核约 1~2 周,含纠错往返整体 2~4 周到上线;2 周无回音可邮件催
- **Basic Launch 考核**:≥7 天且 ≥500 plays,盯平均游玩时长/转化/留存三项基准
- **Full Launch 前置**(过审邀请后):接 SDK(v3 桥可直接抄 `pov-ride-world` v611 的 `__CG` 模式)+ Data Module 云存档(progress.ts 4 个 localStorage 调用点包抽象层)+ gameplayStart + SDK muting 补勾 + loadingStart/Stop
- **itch.io 先行策略**(技能默认顺序):itch 无审核即时上线,`publish-assets/itch/` 已有 630×500 封面;重打 itch zip 先删旧 zip(hash 文件名增量追加会体积翻倍)
- 提交包产物 `game.zip` 两处 gitignore 不入库,本目录为唯一归档位
