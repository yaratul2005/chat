---
name: rust-hybrid-realtime
description: WebSocket protocol, Rust Axum matchmaking conventions, and frontend-backend integration guidelines for strangerchat.help.
---

# Rust + Hybrid Real-Time Protocol

## Endpoints (Planned & Scaffolded)
- `GET /health` — Health & active-connection telemetry JSON (`status`, `online_users`, `engine`).
- `GET /ws` — WebSocket upgrade endpoint for matchmaking and live stranger chat.

## WebSocket Message Envelope (JSON)
All client <-> server frames use a tagged enum (`type` field):

### Client -> Server
- `{ "type": "find_match", "interests": ["rust", "music"] }`
- `{ "type": "message", "text": "hello!" }`
- `{ "type": "typing", "is_typing": true }`
- `{ "type": "skip" }`
- `{ "type": "ping" }`

### Server -> Client
- `{ "type": "queued", "position": 1 }`
- `{ "type": "matched", "session_id": "uuid", "common_interests": ["rust"] }`
- `{ "type": "message", "from": "stranger", "text": "hey!", "ts": 1700000000 }`
- `{ "type": "typing", "is_typing": true }`
- `{ "type": "stranger_left" }`
- `{ "type": "pong" }`

## Development Mode
When the Rust backend is offline or still being built, the frontend homepage and interactive preview sandbox should gracefully fall back to a local simulated matching/chat preview while displaying live connection status clearly.
