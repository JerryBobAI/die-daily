#!/bin/zsh
# die-daily 发布前全量验证（单一入口）
# 用法：bash checks/verify.sh [--fast]
#   --fast  只跑第①层静态红线（秒级）
#   全量    ① 红线 → ② 图鉴 → ③ 30 关回归（数分钟，需 8765 服务）
# 退出码：任一层失败即非零。
cd "$(dirname "$0")/.."
FAIL=0

echo '── ① 关卡红线（静态） ──'
node checks/check-levels.mjs || FAIL=1

if [ "$1" = "--fast" ]; then
  [ $FAIL -eq 0 ] && echo 'VERIFY-FAST-PASS' || echo 'VERIFY-FAST-FAIL'
  exit $FAIL
fi

echo '── ② 死法图鉴 ──'
node checks/dd-dex-verify.mjs || FAIL=1
echo '── ② 通关图鉴 ──'
node checks/dd-cleardex-verify.mjs || FAIL=1

echo '── ③ 30 关自动回归 ──'
BASE=''
if curl -s -o /dev/null --noproxy '*' --max-time 3 http://localhost:8765/index.html; then
  BASE='http://localhost:8765'
elif curl -s -o /dev/null --noproxy '*' --max-time 3 http://localhost:8837/index.html; then
  BASE='http://localhost:8837'   # dtl die-daily 端口
else
  echo '✗ 8765/8837 均无服务：先 dtl die-daily（app/dist 必须先 npm run build）'
  FAIL=1
fi
if [ -n "$BASE" ]; then
  echo "服务：$BASE"
  OUT=$(DD_BASE_URL="$BASE" bash checks/dd-regress-all.sh 2>&1)
  echo "$OUT" | grep -E '^L[0-9]+ ' || true
  FAILS=$(echo "$OUT" | grep -cE '^L[0-9]+ .*FAIL')
  echo "$OUT" | tail -3
  if [ "$FAILS" -gt 0 ]; then
    echo "✗ $FAILS 关 FAIL"
    FAIL=1
  fi
fi

[ $FAIL -eq 0 ] && echo 'VERIFY-PASS' || echo 'VERIFY-FAIL'
exit $FAIL
