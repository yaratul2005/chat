# strangerchat.help

A high-contrast, ultra-responsive stranger chatting platform built with a **Rust + modern hybrid web** architecture.

- **Repository:** https://github.com/yaratul2005/chat
- **Domain:** `strangerchat.help`

## Project Structure

```text
chat/
├── Dockerfile           # Multi-stage production build (Node + Rust + Debian slim)
├── docker-compose.yml   # One-command container deployment on port 8080
├── skills/              # Development & deployment context for strangerchat.help
├── frontend/            # Responsive React + TypeScript + Vite foundation (dark & white theme)
├── backend/             # Rust (Axum + Tokio + WebSocket) matchmaker + static SPA server
└── deploy/              # Caddyfile, systemd unit, and Azure VM bootstrap script
```

## One-Command Production Deploy (Docker)

```bash
git clone https://github.com/yaratul2005/chat.git
cd chat
docker compose up -d --build
```

The single container serves:
- `/` — Built `frontend/dist` SPA
- `/ws` — Live Rust WebSocket stranger matchmaker
- `/health` — Health & online user count JSON

Point your reverse proxy (Caddy/Nginx/Cloudflare Tunnel) to `127.0.0.1:8080`.

## Local Development

**Frontend (with dev sandbox fallback):**
```bash
cd frontend
npm install
npm run dev
```

**Rust Backend (requires Rust/Cargo):**
```bash
cd backend
cargo run --release
```
