#!/usr/bin/env sh
# 一键部署：自动生成 .env / SESSION_SECRET，然后构建并启动容器
set -e
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "已生成 .env"
fi

if ! grep -qE '^SESSION_SECRET=.+' .env; then
  if command -v openssl >/dev/null 2>&1; then
    SECRET=$(openssl rand -hex 32)
  elif command -v node >/dev/null 2>&1; then
    SECRET=$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")
  elif command -v python3 >/dev/null 2>&1; then
    SECRET=$(python3 -c "import secrets; print(secrets.token_hex(32))")
  else
    echo "未找到 openssl/node/python3，请手动在 .env 中设置 SESSION_SECRET（32 位以上）" >&2
    exit 1
  fi
  sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=$SECRET|" .env
  echo "已生成 SESSION_SECRET"
fi

# 优先使用传入的 APP_URL；否则尝试用本机第一个局域网 IP
if [ -n "$APP_URL" ]; then
  sed -i "s|^APP_URL=.*|APP_URL=$APP_URL|" .env
else
  IP=$(hostname -I 2>/dev/null | awk '{print $1}')
  if [ -n "$IP" ]; then
    sed -i "s|^APP_URL=.*|APP_URL=http://$IP:8916|" .env
  fi
fi

docker compose up -d --build
docker compose ps
echo "部署完成，请访问 http://<NAS-IP>:8916"
