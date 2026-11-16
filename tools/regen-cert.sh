#!/usr/bin/env bash
# 重签局域网 HTTPS 服务器证书，然后重启静态服务。
#
# 用途：Mac 的局域网 IP 变了（DHCP 重新分配）之后，旧服务器证书的 SAN 对不上，
# iPhone 会报「证书地址不匹配」。跑一次本脚本即可——iPhone 不用动，它信任的是
# 根 CA（certs/ca.pem），不是这张服务器证书。
#
# 用法：tools/regen-cert.sh [port]     默认 8843
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${1:-8843}"
IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
HOST="$(scutil --get LocalHostName 2>/dev/null || true)"
[ -n "$IP" ] || { echo "拿不到局域网 IP：确认已连 Wi-Fi / 有线网"; exit 1; }
[ -n "$HOST" ] || HOST="$(hostname -s)"
HOST_LC="$(printf '%s' "$HOST" | tr '[:upper:]' '[:lower:]')"

mkdir -p certs
cd certs

# 首次运行没有 CA 就现生成一套；已有则只重签服务器证书。
if [ ! -f ca.pem ] || [ ! -f ca-key.pem ]; then
  echo "未找到根 CA，生成一套新的（iPhone 需要重新安装并信任一次）"
  openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
    -keyout ca-key.pem -out ca.pem -subj "/CN=Die Daily Local CA/O=Local Dev" 2>/dev/null
fi

cat > server.ext <<EOF
subjectAltName=DNS:localhost,DNS:${HOST}.local,DNS:${HOST_LC}.local,IP:127.0.0.1,IP:${IP}
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
EOF

openssl req -newkey rsa:2048 -sha256 -nodes \
  -keyout server-key.pem -out server.csr -subj "/CN=${HOST}.local" 2>/dev/null
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
  -out server.pem -days 397 -sha256 -extfile server.ext 2>/dev/null

echo "已重签服务器证书（397 天）："
openssl x509 -in server.pem -noout -ext subjectAltName | sed 's/^/  /'
cd ..

# 重启服务：先按端口找旧进程，没有就跳过。
OLD="$(lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null || true)"
if [ -n "$OLD" ]; then
  kill $OLD 2>/dev/null || true
  sleep 0.5
fi
nohup node tools/serve-https.mjs "$PORT" > /tmp/diedaily-https.log 2>&1 &
sleep 0.9
CODE="$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:${PORT}/index.html" || true)"
echo "服务已重启：https://${IP}:${PORT}/index.html -> ${CODE:-failed}"
echo "日志：/tmp/diedaily-https.log"
