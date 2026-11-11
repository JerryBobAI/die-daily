#!/bin/bash
# 一键开局：构建最新 dist → 复用/启动 localhost:8765 → 自动开浏览器。
# 必须走 localhost 玩：file:// 打开时 File System Access API 不可用，
# 产物自动落 die-daily 目录的功能整个失效（只能兜底浏览器下载）。
set -e
cd "$(dirname "$0")/.."

npm run build --silent >/dev/null || { echo "构建失败"; exit 1; }

if curl -s -o /dev/null http://localhost:8765; then
  echo "8765 已在服务，直接复用"
else
  nohup python3 -m http.server 8765 -d dist >/tmp/diedaily-server.log 2>&1 &
  echo $! > /tmp/diedaily-server.pid
  sleep 1
fi

open http://localhost:8765
echo "→ http://localhost:8765 （日志 /tmp/diedaily-server.log；停止：kill \$(cat /tmp/diedaily-server.pid 2>/dev/null)）"
