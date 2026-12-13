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

## Single-Instance Deployment (Docker)

```bash
git clone https://github.com/yaratul2005/chat.git
cd chat
docker compose up -d --build
```

The single container serves:
- `/` — Built `frontend/dist` SPA
- `/api/v1/*` — Session, directory, report, and block endpoints
- `/ws` — Authenticated Rust WebSocket matchmaker
- `/healthz` — Health & online user count JSON

The service binds to `127.0.0.1:8080` on the host. Put the included Caddy config in front of it for HTTPS and WebSocket proxying. The compose file stores moderation reports in a named volume.

Each browser tab/device can hold an authenticated `/ws` connection. One-to-one messages are persisted per conversation, delivered live to the recipient's connected devices, and remain available in the inbox when the recipient is offline.

## Production Readiness

The frontend production build is available, but this app is **not ready for an unrestricted public launch**. Profiles, sessions, moderation and conversation metadata are stored in MongoDB (locally or in a MongoDB-compatible Azure DocumentDB cluster); chat message bodies are stored in per-conversation JSONL files under `CHAT_HISTORY_DIR` and are never written to MongoDB. Message history is retained in per-conversation JSONL files without automatic age- or count-based deletion. MongoDB stores conversation participants, profile snapshots, and current inbox metadata. Message bodies are file-backed historical records; recent conversation metadata changes as people chat. Existing MongoDB message arrays are migrated to files at startup. The history directory is primary message storage, not a backup: keep encrypted backups off the VM and test restoration. Presence, blocks and active chat state remain in process memory and disappear on restart. Offline profiles stay discoverable until 29 days of inactivity, when their session expires and their username becomes available. A username is unique to one session at a time. MongoDB stores hashed session cookies, browser-cookie IDs, and IP identifiers. When `ADMIN_IP_ENCRYPTION_KEY` is configured as a 64-character hex key, session IP addresses are additionally encrypted in the session record and expire with it; the admin console reveals them on demand with an audit event. The CRM can issue time-limited or indefinite IP bans, storing the address encrypted and the matching hash until the ban expires or is released. Older sessions have no recoverable IP address. JSONL reports include usernames and SHA-256 network identifiers; treat the file as sensitive and restrict access. Under-18 reports impose a 24-hour network restriction restored from the report log. The owner moderation console is available at `/admin` after configuring `ADMIN_USERNAME` and an Argon2 `ADMIN_PASSWORD_HASH` on the backend host. Admin sessions, moderation reports, restrictions, IP bans, and audit events use MongoDB; the JSONL report file remains as a legacy import/mirror. Cloudflare Turnstile protects guest session creation and admin sign-in when its site and secret keys are configured. Self-declared age is not age assurance. Do not enable image sharing until uploads are validated, sanitized, and scanned. A real launch also needs an operational abuse-review process and age-assurance/legal review for the places served.

Release binaries require `PUBLIC_ORIGIN`, for example `https://strangerchat.help`. Set `ALLOWED_ORIGINS` for any additional browser origins. Store `REPORTS_PATH` on persistent, access-controlled storage and restrict access to report contents.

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

## Windows VM and IIS

For the Windows VM deployment, follow [deploy/windows-iis.md](deploy/windows-iis.md). Keep the Rust process on loopback behind IIS/ARR, and only trust Cloudflare IP headers after restricting direct origin access.

The admin portal setup and password-hash configuration for Windows IIS are documented in [deploy/windows-iis.md](deploy/windows-iis.md#owner-admin-portal).
