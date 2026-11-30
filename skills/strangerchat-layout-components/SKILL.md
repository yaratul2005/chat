---
name: strangerchat-layout-components
description: Complete page layout structure, every UI component's anatomy, props contract, visual states, and responsive behaviour for strangerchat.help. Read this before building any screen or component.
---

# strangerchat.help — Page Layout & Component Anatomy

## Page Shell

The root wrapper (`<div class="page-shell">`) is a vertical flex column that fills `min-height: 100dvh` (uses `dvh` to handle mobile virtual-keyboard shrinkage cleanly). Two radial gradients are anchored at the top-left (cyan glow) and top-right (violet glow) over `--bg-void`.

```
┌────────────────────────────────────────────┐
│  NAVBAR  (sticky, 70px, backdrop-blur)     │
├────────────────────────────────────────────┤
│                                            │
│  HERO SECTION  (2-col grid on ≥960px)      │
│  ┌──────────────┐  ┌──────────────────┐   │
│  │  HERO COPY   │  │   CHAT PREVIEW   │   │
│  │  (left col)  │  │   (right col)    │   │
│  └──────────────┘  └──────────────────┘   │
│                                            │
│  TECH PILLARS SECTION  (4-col on ≥1024px)  │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐     │
│  │ P-01 │ │ P-02 │ │ P-03 │ │ P-04 │     │
│  └──────┘ └──────┘ └──────┘ └──────┘     │
│                                            │
├────────────────────────────────────────────┤
│  FOOTER  (single row, space-between)       │
└────────────────────────────────────────────┘
```

---

## Component: Navbar

**Purpose**: Global site header, brand identity, live backend status, primary CTA.

**Structure**:
```
[Brand Mark tile "S/"] [wordmark "strangerchat.help"]    [Status Pill]  [Start Chat Button]
```

**Visual States**:
| Element | Resting | Active/Online |
|---|---|---|
| Pulse dot | Cyan + `dev` label | Lime + `RUST WS LIVE` label |
| Background | `--bg-glass` + `backdrop-filter: blur(14px)` | Same |
| Border bottom | `1px solid --border-subtle` | Same |

**Responsiveness**:
- On mobile (`<640px`) the status pill text `• <50ms` is hidden (`display:none`) — only the dot + label remain.
- Brand name shortens naturally; never hide the brand mark or CTA.

**Behaviour**:
- `position: sticky; top: 0; z-index: 40` — always visible during scroll.
- Clicking **Start Chat** fires `onStartChat` → increments `matchTrigger` → triggers the chat preview to skip/rematch.

---

## Component: Hero Copy Block (Left Column)

**Purpose**: Primary conversion area — headline, interests selector, CTAs, stats strip.

**Structure (top to bottom)**:

```
[Eyebrow pill]           ← "strangerchat.help • Rust + Hybrid Real-Time"
[H1 Display Headline]    ← "Talk to strangers instantly. Zero friction."
[Subtitle Paragraph]     ← 1-2 sentence value prop, muted, max 56ch
[Interests Box]
  [Label: "Pick vibes (optional)"]
  [Tag chips: #Rust & Systems, #Late Night, #Music…]
[CTA Row]
  [Primary: "Match with a Stranger →"]  (white fill)
  [Secondary: "Hybrid Stack"]           (outline)
[Telemetry Strip]
  [< 25ms RUST MATCHMAKER]  [0 Logs EPHEMERAL BY DEFAULT]  [100% RESPONSIVE HYBRID UI]
```

**Eyebrow Pill**: Cyan background at 8% opacity, cyan border at 35% opacity. `JetBrains Mono 700`, uppercase, `0.78rem`.

**H1 Rules**:
- The word `strangers` is wrapped in `.highlight-badge` (white fill, dark text) to create an inverted callout.
- The word `instantly.` follows with `.highlight-cyan` for the electric accent.
- Font: `Space Grotesk 700`, `clamp(2.45rem, 5.5vw, 4.5rem)`, tracking `-0.04em`.

**Interests / Tag Chips**:
- Default state: `--bg-surface` fill, `--border-subtle`, `--text-soft`.
- Active state (clicked/selected): violet background at 18% opacity, `--accent-violet` border, `--text-white`. 
- Multiple chips can be active simultaneously.
- Selected topics are passed as `interests[]` in the WebSocket `find_match` message so the Rust matchmaker can preference-match.

**Telemetry Strip**:
- Separated from CTAs by a `1px solid --border-subtle` top border with `2rem` padding.
- Values in `Space Grotesk 700 1.35rem`, labels in `JetBrains Mono 0.75rem --text-muted` uppercase.

---

## Component: Chat Preview Card (Right Column)

**Purpose**: The interactive "proof of concept" — demonstrates live matching, messaging, typing, and skipping. Functions as both a demo for homepage visitors and the actual real-time chat UI once connected to the Rust WebSocket backend.

**Structure**:
```
┌─────────────────────────────────────────────┐  ← border-radius: 20px
│ HEADER BAR (--bg-elevated)                  │
│ [● Pulse] [Status Label]   [Mode Tag] [Next]│
├─────────────────────────────────────────────┤
│ MESSAGE AREA (flex column, overflow-y auto) │
│                                             │
│        ┌────── system ──────┐               │
│        │ Connected #4092    │               │
│        └────────────────────┘               │
│                                             │
│  ┌─────────────────────────┐                │
│  │ Stranger bubble (left)  │                │  ← --bg-elevated, border-subtle
│  └─────────────────────────┘                │
│                                             │
│           ┌─────────────────────────┐       │
│           │   Your bubble (right)   │       │  ← --surface-white, dark text
│           └─────────────────────────┘       │
│                                             │
│        ┌────── system ──────┐               │
│        │ Stranger is typing │               │
│        └────────────────────┘               │
├─────────────────────────────────────────────┤
│ INPUT BAR (--bg-elevated)                   │
│ [text input ──────────────────] [Send btn]  │
└─────────────────────────────────────────────┘
```

**Chat Card Header States**:
| Status | Pulse Color | Label | Mode Tag |
|---|---|---|---|
| `idle` | Coral | "Disconnected" | `LOCAL DEV` or `WS /ws` |
| `matching` | Cyan (animated) | "Finding Stranger..." | — |
| `connected` | Lime (animated) | "Stranger Connected" | `WS /ws` or `LOCAL DEV` |

**Message Bubble Rules**:
- **System messages**: Centered pill shape, `--bg-void` at 4% opacity, `JetBrains Mono 0.75rem`, `--text-muted`. Used for: connection events, queue position, typing indicator, disconnect notices.
- **Stranger bubbles**: Left-aligned, `--bg-elevated`, `--border-subtle` border, bottom-left corner radius flattened to `4px`.
- **Your bubbles**: Right-aligned, `--surface-white` fill, `--text-on-white`, bottom-right corner radius flattened to `4px`.
- Max width of any bubble: `82%` of container width.
- Auto-scroll to bottom on new message via `scrollIntoView({ behavior: 'smooth' })`.

**Input Bar Rules**:
- Disabled when `status !== 'connected'` — placeholder changes to "Waiting for match...".
- On focus: input border upgrades from `--border-subtle` to `--accent-cyan`.
- Typing events: fires WS `typing { is_typing: true }` on keystroke; debounced `typing { is_typing: false }` after 1500ms of silence.

**Next Button**:
- Coral danger style (subtle coral background + coral border).
- In live mode: sends `{ type: "skip" }` to WS — backend notifies current stranger and re-queues you.
- In dev sandbox: simulates 550ms queue delay then spawns a new stub stranger.

**Height**:
- `500px` on desktop/tablet.
- `440px` on mobile (`<640px`).

---

## Component: Tech Pillars Grid

**Purpose**: Below-the-fold trust section — explains the 4 engineering pillars of the platform.

**4 Pillars**:
| # | Kicker Color | Title | Key Idea |
|---|---|---|---|
| 01 | Cyan | Axum + Tokio Concurrency | Rust async WebSocket engine |
| 02 | Lime | WebSockets + WebRTC Ready | Hybrid transport layer |
| 03 | Violet | Ephemeral Privacy | Zero accounts, zero logs |
| 04 | Coral | Dark & White Contrast | Responsive design system |

**Card Anatomy**:
```
[Kicker: "01 / RUST CORE" in accent color, Mono 700 uppercase]
[Title: "Axum + Tokio Concurrency" in Space Grotesk 700]
[Description: 1-2 sentences in Inter 400 --text-muted]
```

**Card Hover**: `border-color` upgrades to `--border-strong` + `translateY(-2px)`.

---

## Component: Status Pill

Reusable across Navbar and future pages. Consists of:
- Animated pulse dot (8×8px circle, colored glow via `box-shadow`)
- Short text label in `JetBrains Mono`
- Optional secondary text (hidden on mobile)
- Background: `--bg-elevated`, border: `--border-subtle`, shape: pill (`border-radius: 9999px`)

---

## Component: Buttons

| Variant | Fill | Text | Hover |
|---|---|---|---|
| `.btn-white` | `--surface-white` | `--text-on-white` | Background → `--accent-cyan` |
| `.btn-outline` | Transparent | `--text-white` | Border → white, bg tint |
| `.btn-danger` | Coral at 14% opacity | `--accent-coral` | Coral at 24% |

All buttons: `Space Grotesk 700`, `border-radius: pill`, `0.75rem 1.4rem` padding, `transform: translateY(1px)` on `:active`.

---

## Component: Footer

Single horizontal bar, `border-top: 1px solid --border-subtle`. Two items:
- Left: "**strangerchat.help** — Development Homepage Foundation" (white bold for brand, muted for subtitle)
- Right: GitHub link in `--accent-cyan` with `↗` arrow, opens in new tab.

Wraps to column on very narrow mobile.
