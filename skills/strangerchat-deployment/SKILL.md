---
name: strangerchat-deployment
description: Production infrastructure, Azure VM (20.2.233.68), Cloudflare DNS/SSL/WebSocket configuration, and deployment workflow for strangerchat.help.
---

# strangerchat.help — Production Deployment Context

## Infrastructure
- **Domain**: `strangerchat.help` (DNS & edge proxy hosted on **Cloudflare**)
- **Origin Server**: Azure VM at public IP `20.2.233.68`
- **Repository**: `https://github.com/yaratul2005/chat`

## Cloudflare Configuration
1. **DNS Records**:
   - `A` record: `@` (`strangerchat.help`) -> `20.2.233.68` (Proxied / Orange Cloud)
   - `A` or `CNAME` record: `www` -> `strangerchat.help` (Proxied / Orange Cloud)
2. **SSL/TLS**:
   - Mode: **Full (strict)** (with Caddy auto-TLS or a Cloudflare Origin Certificate installed on the VM).
   - **Always Use HTTPS**: Enabled.
3. **Network**:
   - **WebSockets**: Enabled (required for `/ws` real-time stranger chat).

## Azure Network Security Group (NSG)
Inbound rules required on the Azure VM (`20.2.233.68`):
- `22` (TCP) — SSH (restrict to your own IP when possible)
- `80` (TCP) — HTTP (ACME / redirect to HTTPS)
- `443` (TCP) — HTTPS (Caddy/Nginx edge)

## Origin Routing (Caddy)
- `/` -> Static built frontend (`frontend/dist`) with SPA fallback (`try_files {path} /index.html`)
- `/ws` -> Reverse proxy to Rust Axum backend (`127.0.0.1:8080`)
- `/health` -> Reverse proxy to Rust Axum backend (`127.0.0.1:8080`)
