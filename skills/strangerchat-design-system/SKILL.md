---
name: strangerchat-design-system
description: Visual identity, dark & white color system, highlight accents, and modern bold typography rules for strangerchat.help.
---

# strangerchat.help — Design System

## Color Palette (Dark & White + Electric Highlights)
The UI uses a stark, high-contrast **dark & white** foundation with sharp **electric highlights** for live status, CTAs, and active states:

- **Primary Dark Surfaces**:
  - `--bg-void`: `#060608` (main canvas)
  - `--bg-surface`: `#0e0f14` (cards, panels, chat container)
  - `--bg-elevated`: `#161821` (inputs, hover states)
- **Crisp White & Light Contrast**:
  - `--text-white`: `#ffffff` (primary headlines, bold highlights)
  - `--surface-white`: `#f8fafc` (high-contrast inverted CTA buttons & badges)
  - `--text-muted`: `#9ca3af` (secondary copy, timestamps)
- **Highlight Accents**:
  - `--accent-cyan`: `#22d3ee` (primary live/online pulse & focus rings)
  - `--accent-lime`: `#a3e635` (matched / active connection indicator)
  - `--accent-coral`: `#fb7185` (skip / disconnect / alert highlight)
  - `--accent-violet`: `#a78bfa` (interest tags & hybrid tech badges)

## Typography
- **Display / Headlines**: `'Space Grotesk', system-ui, sans-serif` — weights `700`–`800`, tight tracking (`-0.03em`), bold editorial scale (`clamp(2.5rem, 6vw, 5.25rem)`).
- **Body / Chat**: `'Inter', system-ui, sans-serif` — clean legibility at `15px–16px`.
- **Mono / Telemetry**: `'JetBrains Mono', monospace` — latency readouts, room IDs, keyboard hints.

## Layout & Responsiveness
- Breakpoints: mobile (`< 640px`), tablet (`640px–1024px`), desktop (`> 1024px`).
- Keep generous negative space on the homepage hero, crisp `1px solid rgba(255,255,255,0.1)` borders, and zero visual clutter.
- Support `prefers-reduced-motion` for all pulse/transition animations.
