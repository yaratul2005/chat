#!/usr/bin/env bash
set -euo pipefail

# Bootstrap Ubuntu/Debian Azure VM (20.2.233.68) for strangerchat.help (No Docker)
APP_DIR="/var/www/strangerchat"
export PATH="$HOME/.cargo/bin:$PATH"

sudo apt-get update
sudo apt-get install -y curl git build-essential pkg-config libssl-dev debian-keyring debian-archive-keyring apt-transport-https

# Install Caddy
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy

# Install Node.js 22 LTS (if not present)
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# Install Rust (if not present)
if ! command -v cargo >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  source "$HOME/.cargo/env"
fi

# Clone or update repo
if [ ! -d "$APP_DIR/.git" ]; then
  sudo mkdir -p "$APP_DIR"
  sudo chown -R "$USER":"$USER" "$APP_DIR"
  git clone https://github.com/yaratul2005/chat.git "$APP_DIR"
else
  sudo chown -R "$USER":"$USER" "$APP_DIR"
  git -C "$APP_DIR" pull --ff-only
fi

# Build frontend
cd "$APP_DIR/frontend"
npm ci
npm run build

# Build Rust backend
cd "$APP_DIR/backend"
cargo build --release

# Install Caddyfile & systemd service
sudo cp "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
sudo cp "$APP_DIR/deploy/strangerchat.service" /etc/systemd/system/strangerchat.service
sudo chown -R www-data:www-data "$APP_DIR"

sudo systemctl daemon-reload
sudo systemctl enable --now strangerchat
sudo systemctl restart caddy

echo "Deployed strangerchat.help successfully!"
