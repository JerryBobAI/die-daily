# 静态服务启动纪律（2026-11-13 全局裁决：路线 1 收窄绑定）

真机/局域网测试需要起静态服务时，**一律用统一监管器**：

```bash
dtl die-daily             # 启动（伺服 app/dist，双绑定 回环+局域网 IP）；已在跑则重启
dtl                       # 查看全机 dev 服务监听状态
dtl stop die-daily        # 停止
```

- **禁止手敲** `vite preview --host` / `python3 -m http.server --bind 0.0.0.0`——全接口监听在公共 Wi-Fi 下同网段可访问（2026-11-13 裁决收紧，已多次纠偏）。
- 双绑定：本机 `http://localhost:8837` 与手机 `http://<当前局域网IP>:8837` 均可访问——**先 curl localhost:8837 确认服务在，再决定要不要起**，探测失败别急着起新的。
- 改完代码要重新发布时：先 build（产物进 `app/dist`），再 `dtl die-daily` 重启伺服。
- 测试结束 `dtl stop die-daily` 还原现场，别留孤儿进程。

## UI 细节备忘

- **「NO SOUND? FLIP THE MUTE SWITCH」静音开关提示要有呼吸动画，且非常微弱**（2026-11-13 用户两次强调：首次提出+8 分钟后验收纠正「没看到呼吸动画」=易漏改，实现时确认动画幅度足够小但仍可感知）。
