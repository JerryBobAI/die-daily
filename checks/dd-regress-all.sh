#!/bin/zsh
# 30 关全量回归：L16=松油策略（新决策关），其余全油自动；全 PASS 0 死=可发布基线
# 前置：cd app && npm run build && python3 -m http.server 8765 -d dist &
cd "$(dirname "$0")/.."
for lv in $(seq 1 30); do
  mode="--auto"
  [ "$lv" = "16" ] && mode="--release"
  out=$(node checks/dd-clear.mjs "$lv" $mode 2>&1 | head -12)
  ok=$(echo "$out" | grep -o '"ok": true' | head -1)
  deaths=$(echo "$out" | grep -o '"deaths": [0-9]*' | head -1)
  t=$(echo "$out" | grep -o '"time": [0-9.]*' | head -1)
  if [ -n "$ok" ]; then
    echo "L$lv PASS $deaths $t"
  else
    echo "L$lv FAIL  $out"
  fi
done
echo REGRESSION-DONE
