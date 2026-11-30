# strangerchat.help

A high-contrast, ultra-responsive stranger chatting platform built with a **Rust + modern hybrid web** architecture.

- **Repository:** https://github.com/yaratul2005/chat
- **Domain:** `strangerchat.help`

## Project Structure

```text
chat/
├── skills/          # Development context & engineering skills for strangerchat.help
├── frontend/        # Responsive React + TypeScript + Vite foundation (dark & white theme)
└── backend/         # Rust (Axum + Tokio + WebSocket) real-time matching & signaling starter
```

## Quick Start (Frontend)

```bash
cd frontend
npm install
npm run dev
```

## Quick Start (Rust Backend — requires Rust/Cargo)

```bash
cd backend
cargo run
```

> See `skills/` for architecture, design tokens, and real-time protocol conventions.
