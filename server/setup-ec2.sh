#!/usr/bin/env bash
set -euo pipefail

# Bootstrap script for Amazon Linux 2023 or Ubuntu EC2 instance.
# Runs the zero-database RAM-only WebSocket server on port 8080 as a systemd service.
# Works whether invoked as `bash server/setup-ec2.sh` or `cd server && bash setup-ec2.sh`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="/opt/ganryu-ws"

echo "[1/4] Installing Node.js 20 if needed..."
if ! command -v node >/dev/null 2>&1; then
  if command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y nodejs20 || sudo dnf install -y nodejs
  elif command -v apt-get >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi
fi

echo "[2/4] Copying server files to ${APP_DIR}..."
sudo mkdir -p "${APP_DIR}"
sudo cp "${SCRIPT_DIR}/package.json" "${SCRIPT_DIR}/index.mjs" "${APP_DIR}/"
if [ -f "${SCRIPT_DIR}/package-lock.json" ]; then
  sudo cp "${SCRIPT_DIR}/package-lock.json" "${APP_DIR}/"
fi

echo "[3/4] Installing server dependencies..."
cd "${APP_DIR}"
if [ -f package-lock.json ]; then
  sudo npm ci --omit=dev
else
  sudo npm install --omit=dev
fi

echo "[4/4] Configuring systemd service (auto-starts on boot and crash)..."
sudo tee /etc/systemd/system/ganryu-ws.service >/dev/null <<'EOF'
[Unit]
Description=Duelo de Ganryu In-Memory WebSocket Server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/ganryu-ws
Environment=PORT=8080
ExecStart=/usr/bin/node /opt/ganryu-ws/index.mjs
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now ganryu-ws
sudo systemctl restart ganryu-ws
sleep 1
sudo systemctl status ganryu-ws --no-pager || true

echo ""
echo "Health check:"
curl -s http://localhost:8080/health && echo ""
