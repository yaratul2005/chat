---
name: strangerchat-rust-dev
description: Rust backend, architecture and UI skeleton guide for StrangerChat (strangerchat.help). Use for any work on its APIs, WebSocket chat, uploads, moderation, database, deployment or screens.
---

# StrangerChat Development Skill

Anonymous 18+ one-to-one chat. Domain: https://strangerchat.help/
Screens: Welcome, Users, Inbox, Chat. Mobile first.

## 1. Working rules

- Inspect the repo before changing it. If code exists and differs from this file, follow the code and report the difference.
- Build one vertical slice at a time: migration, repo, service, handler, test, client type.
- The server is the authority. Never trust sender ID, age, gender, country or file type from the client.
- No `unwrap()`/`expect()` on request paths. No `unsafe`.
- Add crates with `cargo add` so versions resolve to current releases. Commit `Cargo.lock`.
- Before finishing: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.

## 2. Stack (proposed defaults)

| Concern | Choice |
|---|---|
| Runtime / web | tokio, axum 0.8 (`ws`, `multipart`) |
| Middleware | tower, tower-http (trace, timeout, limit, compression) |
| Database | PostgreSQL, sqlx 0.9 (needs Rust 1.94+) |
| Ephemeral state | Redis: sessions, presence, rate limits, pub/sub |
| Serialization | serde, serde_json |
| IDs / time | uuid (v7), time |
| Errors / logs | thiserror, tracing, tracing-subscriber |
| Images | `image` crate, S3-compatible storage |
| Edge | Cloudflare, then Caddy or Nginx |

axum 0.8 path parameters are written `/{id}`, not `/:id`.

## 3. Workspace layout

```
strangerchat/
  Cargo.toml            # workspace
  crates/
    server/             # bin: main, config, router, state, middleware, shutdown
      src/http/         # sessions, users, conversations, uploads, reports, health
      src/ws/           # upgrade, connection, hub, dispatch
    domain/             # pure types and rules; no axum, sqlx or redis
    services/           # use cases: session, presence, chat, contact, moderation, media
    infra/              # postgres repos, redis, object storage, geo
    protocol/           # REST DTOs and WS events shared with the client
  migrations/
  web/                  # frontend
  deploy/               # Dockerfile, compose.yml, Caddyfile
  .env.example
```

Dependency direction: `server -> services -> domain`; `infra` implements traits that `services` defines; `server` wires them together.

## 4. Domain model

```rust
pub struct UserId(pub uuid::Uuid);

pub enum Gender { Male, Female }

pub struct Age(u8);               // constructor rejects < 18 and > 99
pub struct Username(String);      // 3-20 chars, [a-z0-9_]
pub struct CountryCode([u8; 2]);  // ISO 3166-1 alpha-2, "ZZ" = unknown

pub struct Profile {
    pub id: UserId,
    pub username: Username,
    pub age: Age,
    pub gender: Gender,
    pub country: CountryCode,
}
```

- Blank username: generate `user` + 8 digits. Reserve names such as admin, mod, support.
- Username is unique among active sessions.
- `Gender` mirrors the wireframe. Adding options later is a product decision; keep the enum extensible.

## 5. Database

| Table | Key columns |
|---|---|
| users | id, username, age, gender, country, created_at, last_seen_at |
| conversations | id, user_lo, user_hi (unique pair, lo < hi), last_message_at |
| messages | id (v7), conversation_id, sender_id, client_msg_id, kind, body, media_id, created_at |
| read_state | conversation_id, user_id, last_read_message_id |
| contacts | owner_id, target_id, status (pending, accepted) |
| blocks | blocker_id, blocked_id |
| reports | id, reporter_id, target_id, conversation_id, reason, evidence, status |
| bans | id, subject_hash, reason, expires_at |
| media | id, owner_id, object_key, mime, bytes, width, height, scan_status |

- Unique `(sender_id, client_msg_id)` makes resends safe.
- Index `messages (conversation_id, id DESC)` and paginate by cursor, never OFFSET.
- Retention: a scheduled job purges idle guests and old messages (start with 24-72 h and publish it). Keep reported evidence separately under its own policy.

## 6. Sessions and country detection

1. `POST /api/v1/sessions` validates the form and issues a random token.
2. Store only the token hash. Send it as an `HttpOnly; Secure; SameSite=Lax` cookie.
3. Check `Origin` on state-changing requests and on the WebSocket upgrade.
4. Country: read `CF-IPCountry` only if the origin accepts traffic solely from Cloudflare. Otherwise use a local GeoIP database. Fallback `ZZ`.
5. Do not request browser geolocation. Do not store raw IPs longer than abuse handling needs.

## 7. REST API

| Method and path | Purpose |
|---|---|
| POST /api/v1/sessions | Create guest session |
| GET /api/v1/me | Current profile |
| DELETE /api/v1/me | End session and delete data |
| GET /api/v1/users?gender=&cursor= | Users list |
| GET /api/v1/inbox?cursor= | Conversations with unread counts |
| GET /api/v1/conversations/{id}/messages?before= | History |
| POST /api/v1/conversations | Open chat with a user |
| POST /api/v1/uploads | Upload image |
| GET /api/v1/media/{id} | Authorized image fetch |
| POST /api/v1/contacts/{user_id} | Request, or accept a pending request |
| DELETE /api/v1/contacts/{user_id} | Decline or remove |
| PUT, DELETE /api/v1/blocks/{user_id} | Block, unblock |
| POST /api/v1/reports | Report user |
| GET /healthz, /readyz | Health checks |

Error shape: `{ "error": { "code": "username_taken", "message": "...", "field": "username" } }`

Every conversation and media request checks that the caller is a participant.

## 8. WebSocket protocol (`GET /ws`)

```rust
#[derive(serde::Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "snake_case")]
pub enum ClientEvent {
    SendMessage { client_msg_id: Uuid, conversation_id: Uuid, body: Option<String>, media_id: Option<Uuid> },
    Typing { conversation_id: Uuid, active: bool },
    MarkRead { conversation_id: Uuid, message_id: Uuid },
    Ping,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "type", content = "data", rename_all = "snake_case")]
pub enum ServerEvent {
    Ready { me: ProfileDto, online_count: u32, unread_total: u32 },
    MessageAck { client_msg_id: Uuid, message: MessageDto },
    Message { message: MessageDto },
    Typing { conversation_id: Uuid, user_id: Uuid, active: bool },
    Read { conversation_id: Uuid, message_id: Uuid },
    Presence { user_id: Uuid, online: bool },
    Counts { online_count: u32, unread_total: u32 },
    ContactRequest { from: ProfileDto },
    Error { code: String, client_msg_id: Option<Uuid> },
    Pong,
}
```

Connection rules:
- Split the socket. One writer task fed by a **bounded** `mpsc`; disconnect slow consumers.
- Hub: `UserId -> Vec<Sender>` so multiple tabs work. Never hold a lock across `.await`.
- Max frame size, max text length (2000 chars), heartbeat every 25 s, idle timeout 60 s.
- Persist, then ack, then deliver.
- Reconnect: client backs off with jitter, refetches missed messages over REST.

## 9. Core functions

| Service | Functions |
|---|---|
| session | `create_guest`, `authenticate`, `end_session` |
| presence | `connect`, `heartbeat`, `disconnect`, `list_users`, `online_count` |
| chat | `open_conversation`, `send_message`, `history`, `inbox`, `mark_read` |
| contact | `request`, `accept`, `remove` |
| moderation | `report`, `block`, `unblock`, `is_blocked`, `ban`, `check_text` |
| media | `validate`, `sanitize`, `scan`, `store`, `authorize_fetch` |
| geo | `country_for_request` |

`send_message` order: authenticate, rate limit, participant check, block and ban check, content check, idempotent insert, ack, fan out.

Presence is a Redis key with TTL, refreshed by heartbeat. Offline only when the last connection ends.

## 10. Errors and state

```rust
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("invalid input: {0}")] Invalid(&'static str),
    #[error("unauthorized")] Unauthorized,
    #[error("forbidden")] Forbidden,
    #[error("not found")] NotFound,
    #[error("conflict")] Conflict,
    #[error("rate limited")] RateLimited,
    #[error("internal")] Internal(#[source] Box<dyn std::error::Error + Send + Sync>),
}
```

Implement `IntoResponse` once in `server`. Log internal causes; never return them.
`AppState` is `Clone` and holds config plus `Arc` services. Load config from env and fail at startup if invalid.

## 11. Trust and safety (launch blockers)

Anonymous chat with image sharing attracts abuse, including child exploitation. Do not launch publicly without these.

- 18+ age gate, terms and privacy pages. Self-declared age is weak: add a report reason "appears under 18" that gets top priority and immediately restricts the account pending review.
- Report and block reachable from every chat. A block hides both users from each other.
- Rate limits per session and IP: session creation, messages, new conversations, uploads, reports.
- Bot challenge (for example Turnstile) on session creation.
- Images: verify magic bytes, cap size and pixels, decode and re-encode (drops EXIF/GPS), random object keys, private bucket.
- Scan every image for known child abuse material before delivery, using a hash-matching service. Fail closed: no scan result, no delivery.
- Received images start blurred, tap to view.
- Admin review queue, bans, audit log, and a written procedure for legal reporting.
- Treat all text as plain text. Set a strict Content Security Policy.
- Get legal advice on age assurance and data rules for the countries served.

## 12. Frontend skeleton map

Framework is open. TypeScript with Svelte or React is a reasonable default. Generate client types from `protocol` (for example with `ts-rs`).

```
/                welcome (redirect to /users if session is valid)
/users           online users
/inbox           conversations
/chat/{id}       conversation
/terms /privacy /safety
```

```
AppShell
  TopTabs: UsersTab(online_count) | InboxTab(unread_total)
  Welcome: AgeInput, UsernameInput, GenderRadio, CountryBadge, AgreeCheck, SubmitButton
  UserListScreen (shared by Users and Inbox)
    GenderFilter: All | Male | Female
    UserRow: Avatar, Username, PresenceDot, Flag, GenderIcon, UnreadBadge?
  ChatScreen
    ChatHeader: Back, Avatar, Username, Presence, Flag, Gender, Report, AddUser, Settings
    MessageList: TextBubble, ImageBubble, TypingIndicator
    Composer: ImageButton, TextInput, SendButton
  Overlays: ReportSheet, SettingsSheet (block, mute, clear, leave), ContactRequestPrompt, Toast, ReconnectBanner
```

| Component | Data | Loading | Empty | Error |
|---|---|---|---|---|
| Welcome | form, country | disabled button with spinner | n/a | inline field errors |
| User list | GET /users + Presence | 6 skeleton rows | "No one online yet" | retry |
| Inbox | GET /inbox + Message | 6 skeleton rows | "No chats yet" | retry |
| Chat history | GET messages + Message | skeleton bubbles | "Say hello" | retry |
| Outgoing message | SendMessage / Ack | "sending" mark | n/a | tap to resend |
| Image | upload progress | placeholder box | n/a | reason and retry |

Client stores: `session`, `connection`, `users`, `inbox`, `messagesByConversation`, `blocked`. One WebSocket per tab, owned by `connection`, dispatching events to the stores.

### UI fixes to the wireframes
- Gender is a single choice: use radio buttons, not two checkboxes.
- Do not prefill age with 18; require the user to enter it.
- Add field labels, a terms/18+ checkbox, and an "All" filter.
- Show presence with shape or text as well as green/red.
- Use SVG flag files; flag emoji do not render on Windows.
- Add a back button in chat.
- Touch targets at least 44 px; respect safe areas and the on-screen keyboard.

### Theme tokens
`--bg`, `--surface`, `--panel` (near black in wireframe), `--text`, `--male` (blue), `--female` (pink), `--online`, `--offline`, `--danger`, `--radius`, `--space-*`. Components use tokens only, so the theme can change later.

## 13. Testing

- Unit: domain validation (age 17/18/99/100, usernames).
- Integration: `#[sqlx::test]` for repos; router tests with `tower::ServiceExt::oneshot`.
- WebSocket: two clients; assert ack, delivery, duplicate `client_msg_id`, blocked sender.
- Security: non-participant access, oversized and disguised uploads, bad Origin, rate limits.
- Load test connection count before launch.

## 14. Deployment

- Multi-stage Dockerfile, non-root user. Compose: app, postgres, redis, proxy.
- Proxy `/api` and `/ws` to the app; serve `web/` same-origin.
- Env: `DATABASE_URL`, `REDIS_URL`, `PUBLIC_ORIGIN=https://strangerchat.help`, `SESSION_SECRET`, `S3_*`.
- Graceful shutdown, migrations as a release step, backups, metrics (connections, send latency, reports).
- Start on one node. Add Redis pub/sub fan-out before running a second.

## 15. Build order

1. Workspace, config, errors, health, CI.
2. Domain, migrations, guest session, country.
3. WebSocket hub, presence, users list.
4. Conversations, messages, inbox, unread.
5. Block, report, rate limits, bans, admin review.
6. Images with sanitizing and scanning.
7. Contacts, settings.
8. UI/UX polish, load test, launch.

Each phase is done when its tests pass and the client types are updated.
