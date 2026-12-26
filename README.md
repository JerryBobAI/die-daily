# Die Daily

死亡写明死因的物理闯关网页小游戏：30 关手工调校，每关三目标，进度本地留存。每一关都短到可以立刻重来，快到可以当天通关。

在线玩：[onemac.fun/game/die-daily/](https://onemac.fun/game/die-daily/) ｜ 档案页：[onemac.fun/works/die-daily/](https://onemac.fun/works/die-daily/)

![Die Daily 首页，点击摩托车开始骑行](docs/screenshots/home.jpg)

<details>
<summary>第 21 关，跨过断层后前轮着地</summary>

![第 21 关，跨过断层后前轮着地](docs/screenshots/play.jpg)

</details>

## 本地运行

构建在 `app/` 子目录（PixiJS v8 + TypeScript）：

```bash
cd app
npm install
npm run build        # 产物 → app/dist/
npm run play         # 本地起服务玩
npm run build:single # 单文件版
npm run check:publish # 发布校验
```

## 结构

```
app/                 游戏工程（PixiJS v8 + TS + 物理引擎）
  index.html         入口
  mechanics.json     关卡机制数据
  dist/              构建产物（进 one-mac）
  electron/          桌面壳
LEVEL_SPEC.md        关卡设计规则
checks/ · capture/   校验与录制工具
publish-assets/      发布物料
```

## 部署（onemac.fun）

one-mac 的 `public/die-daily/` 取 `app/dist/` 构建产物，由其 `scripts/sync-sites.sh die-daily` 自动 build + 同步。

GitHub 仓库用途：源码备份（JerryBobAI/die-daily，private）。
