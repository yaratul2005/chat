---
name: strangerchat-visual-language
description: Complete visual design language for strangerchat.help — colors, typography, spacing, elevation, motion, iconography, and brand identity. This is the single source of truth for every pixel decision.
---

# strangerchat.help — Visual Design Language

## Brand Identity

**strangerchat.help** is built around a single emotional promise: **instant human connection with zero friction**. The brand must feel:

- **Fast** — snappy transitions, no loading spinners where avoidable
- **Private** — dark, low-noise environment that feels safe and anonymous
- **Electric** — highlights that signal liveness, activity, and energy
- **Modern & bold** — editorial-weight typography, not bubbly or playful

The wordmark is `strangerchat.help` in lowercase, always in `Space Grotesk Bold`. Never use all-caps for the wordmark. The short-form brand mark is `S/` rendered in a white square tile with rounded corners.

---

## Color System

### Foundation (Dark & White)

The UI lives on a near-black canvas. White is used exclusively for primary action elements and high-contrast text — never as a background surface for content.

| Token | Hex | Usage |
|---|---|---|
| `--bg-void` | `#060608` | Main page canvas, outermost background |
| `--bg-surface` | `#0e0f14` | Cards, chat container, modal backgrounds |
| `--bg-elevated` | `#161821` | Input fields, header bars, hover states |
| `--bg-glass` | `rgba(14,15,20,0.78)` | Navbar backdrop blur overlay |
| `--text-white` | `#ffffff` | Display headings, active labels, bold copy |
| `--text-soft` | `#e2e8f0` | Body copy on dark surfaces |
| `--text-muted` | `#94a3b8` | Timestamps, secondary labels, helper text |
| `--surface-white` | `#ffffff` | CTA button fills, brand mark tile |
| `--text-on-white` | `#060608` | Text on white-filled button surfaces |
| `--border-subtle` | `rgba(255,255,255,0.10)` | Default card & section borders |
| `--border-strong` | `rgba(255,255,255,0.24)` | Focus rings, hover border upgrades |

### Electric Highlight Accents

Accent colors are **never used as backgrounds**. They appear as:
- Text highlights
- Glow dots (pulse animations)
- Thin borders on active/interactive states
- Badge fills at very low opacity (8–18%)

| Token | Hex | Semantic Role |
|---|---|---|
| `--accent-cyan` | `#22d3ee` | Live / Online / Primary CTA glow — the "alive" color |
| `--accent-lime` | `#a3e635` | Match found / Connected / Success |
| `--accent-coral` | `#fb7185` | Skip / Disconnect / Alert / Danger |
| `--accent-violet` | `#a78bfa` | Interest tags / Feature badges / Tech details |

### Color Usage Rules
1. **Never** place two accent colors adjacent to each other without a neutral buffer.
2. **Never** use accent colors for large filled backgrounds — only text, borders, and low-opacity overlays.
3. White (`--surface-white`) is the only "bright" fill allowed — only for the primary action button and the brand mark.
4. All dark surfaces use the `--bg-*` scale; never use pure `#000000`.

---

## Typography

### Font Stack

| Role | Family | Weights Used |
|---|---|---|
| **Display / Headlines** | `Space Grotesk`, system-ui | `700` (default), `600` (sub-heads) |
| **Body / Chat / UI** | `Inter`, system-ui | `400`, `500`, `600` |
| **Mono / Code / Stats** | `JetBrains Mono`, ui-monospace | `500`, `700` |

### Type Scale

| Level | Size | Weight | Tracking | Usage |
|---|---|---|---|---|
| Hero Display | `clamp(2.45rem, 5.5vw, 4.5rem)` | `700` | `-0.04em` | Homepage H1 only |
| Section Heading | `clamp(1.65rem, 3vw, 2.3rem)` | `700` | `-0.03em` | Feature section H2s |
| Card Title | `1.12rem` | `700` | `-0.02em` | Pillar/feature card H3 |
| Body | `1rem / 16px` | `400` | `0` | General prose |
| Body Strong | `1rem / 16px` | `600` | `0` | Emphasized inline text |
| Small / Label | `0.85rem` | `500–600` | `0` | UI labels, tag chips |
| Mono Label | `0.72–0.78rem` | `700` | `0.06–0.08em` | UPPERCASE kickers, stat labels, pill text |
| Chat Message | `0.92rem` | `400–500` | `0` | Chat bubbles |

### Typography Rules
1. Display headings must use `Space Grotesk`. Never set display text in `Inter`.
2. Any uppercase label must be in `JetBrains Mono` with `letter-spacing: 0.06em+`.
3. Accent-colored words inside body copy must be `font-weight: 700` — not just colored.
4. Line height for display: `1.0–1.05`. Body: `1.5–1.6`. Chat: `1.45`.

---

## Spacing & Layout Grid

### Spacing Scale (8px base)
```
4px   — micro gap (icon to label)
8px   — small gap (between chips, inline items)
12px  — component internal padding (compact)
16px  — base unit — default padding, gap between list items
20px  — section internal padding, container horizontal pad
24px  — card padding, group spacing
32px  — large component gap
48px  — section vertical rhythm (mobile)
72px  — section vertical rhythm (desktop)
```

### Container
- Max width: `1200px`
- Horizontal padding: `20px` (mobile), `32px` (tablet+)
- Always centered with `margin: 0 auto`

### Responsive Breakpoints
| Name | Min Width | Columns |
|---|---|---|
| Mobile | `0` | 1 |
| Tablet | `640px` | 2 |
| Laptop | `960px` | 2 (hero split) |
| Desktop | `1024px` | 4 (pillars) |

---

## Border Radius

| Token | Value | Usage |
|---|---|---|
| `--radius-sm` | `8px` | Small interactive elements |
| `--radius-md` | `14px` | Cards, feature tiles |
| `--radius-lg` | `20px` | Chat container, modal sheets |
| `--radius-pill` | `9999px` | Buttons, chips, status pills, tags |

---

## Elevation & Depth

**No drop shadows on dark surfaces.** Depth is communicated with:
1. **Background color stepping** — `--bg-void` → `--bg-surface` → `--bg-elevated`
2. **Border contrast** — `--border-subtle` on resting state, `--border-strong` on hover/active
3. **A single shadow only on the chat card** when it floats above the page:
   `box-shadow: 0 24px 60px rgba(0,0,0,0.55)`

---

## Motion & Animation

### Principles
- All motion is **functional** (confirms interaction, shows liveness) — never decorative.
- Always respect `prefers-reduced-motion: reduce`.
- Default easing: `ease` at `0.15s` for micro-interactions (hover, press).
- Entrance animations: `0.25s ease-out`.

### Key Animations

**Pulse dot (live status indicator)**
```css
@keyframes pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.55; transform: scale(0.85); }
}
animation: pulse 2s ease-in-out infinite;
```
- Cyan pulse = dev sandbox / searching
- Lime pulse = matched / connected
- Coral pulse = error / alert state

**Button press**: `transform: translateY(1px)` on `:active`

**Card hover lift**: `transform: translateY(-2px)` on `.pillar-card:hover`

**Matching queue dots** (future): 3-dot typing indicator style shimmer on the chat system message during queue wait.

---

## Iconography

No icon library. Use **Unicode symbols** and **CSS shapes** only:
- `→` / `↗` — directional CTAs
- `↻` — Next / Skip action
- `•` — Separator in pills
- Pulse dot = `width:8px; height:8px; border-radius:50%` with glow `box-shadow`
- Status indicator glow: `box-shadow: 0 0 10px <accent-color>`

---

## Brand Voice in UI Copy

| Context | Tone | Example |
|---|---|---|
| Headlines | Bold, declarative, human | "Talk to strangers instantly. Zero friction." |
| CTA buttons | Active, imperative, short | "Match with a Stranger →", "Start Chat", "Next ↻" |
| System messages | Mono, clinical, sparse | "Connected with Stranger #4092", "In queue (#1)" |
| Error / alert | Direct, non-alarming | "Stranger disconnected. Click Next to match again." |
| Feature labels | ALL CAPS mono | "RUST MATCHMAKER", "EPHEMERAL BY DEFAULT" |
