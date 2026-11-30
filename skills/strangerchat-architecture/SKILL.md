---
name: strangerchat-architecture
description: Core system architecture, hybrid Rust + web stack, ephemeral matching model, and project conventions for strangerchat.help.
---

# strangerchat.help — Architecture Context

## Vision
`strangerchat.help` is an instant, anonymous, zero-friction stranger chatting platform engineered for sub-50ms responsiveness across desktop and mobile devices.

## Hybrid Technology Stack
- **Frontend (`frontend/`)**: Vite + React + TypeScript with a responsive CSS token system (dark & crisp white surfaces, electric highlight accents, modern bold typography).
- **Backend (`backend/`)**: Rust (`axum`, `tokio`, `tokio-tungstenite` / Axum WebSockets, `serde`) for deterministic memory safety, lock-free/async matchmaking queues, and high-concurrency WebSocket connections.
- **Hybrid Real-Time Layer**:
  - WebSockets for instant text chat, presence, typing indicators, and matchmaking state.
  - Optional WebRTC data/media signaling relayed over the Rust WebSocket server for peer-to-peer voice/video upgrades.
  - Optional Rust-to-WASM modules for client-side message sanitization, rate-limit token buckets, or lightweight E2EE key exchange.

## Core Principles
1. **Ephemeral by Default**: No persistent chat history or user accounts required to start chatting.
2. **Instant Match & Skip**: One-click or keyboard-shortcut (`Esc` / `Enter`) transition from one stranger to the next.
3. **Mobile-First Responsiveness**: Full-viewport (`100dvh`) layout that handles mobile virtual keyboards cleanly without layout shift.
4. **Safety & Moderation**: Client + server rate limiting, instant report/skip actions, and clear community guidelines.
