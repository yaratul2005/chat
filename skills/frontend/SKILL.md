---
name: strangerchat-ui-ux
description: UI/UX base structure and dark/white design system for StrangerChat (strangerchat.help). Use for any screen, component, layout, theme, CSS, copy, motion or accessibility work on this project.
---

# StrangerChat UI/UX Skill

Mobile-first 18+ chat. Screens: Welcome, Users, Inbox, Chat.
For APIs and events, use the `strangerchat-rust-dev` skill.

## 1. Design direction

**Black and white carry the interface. Colour only carries information**: gender, presence, unread and danger. Never use those colours as decoration.

The signature element is the person row: a solid pill on a charcoal panel, taken from the wireframe. Keep everything around it plain. No gradients, glows or decorative shadows.

## 2. Themes

Two themes: white (default when the system is light) and dark. Follow `prefers-color-scheme`, let Settings override it, and store the choice. Set `data-theme` on `<html>` before first paint with a small same-origin script to avoid a flash.

```css
:root{
  --bg:#FFFFFF; --surface:#F2F2F3; --text:#141314; --muted:#5C5A5E; --line:#85838A;
  --panel:#1E1C1D; --on-panel:#FFFFFF; --row:#FFFFFF; --on-row:#141314;
  --action:#141314; --on-action:#FFFFFF;
  --male:#4F6BFF; --female:#D9368F; --online:#148F43; --offline:#D64550;
  --danger:#C92A3A; --on-danger:#FFFFFF;
  --radius-s:8px; --radius-m:16px; --radius-full:999px;
  --space-1:4px; --space-2:8px; --space-3:12px; --space-4:16px; --space-5:24px; --space-6:32px;
  --font:"Figtree",system-ui,sans-serif;
  --text-s:.875rem; --text-m:1rem; --text-l:1.25rem; --text-xl:2rem;
  --fast:120ms; --base:200ms;
}
:root[data-theme="dark"]{
  --bg:#0D0C0D; --surface:#1A191B; --text:#F5F5F6; --muted:#A9A7AD; --line:#77757C;
  --panel:#1A191B; --on-panel:#F5F5F6; --row:#2A282B; --on-row:#FFFFFF;
  --action:#FFFFFF; --on-action:#141314;
  --danger:#C92A3A;
}
```

Components use tokens only. No raw hex outside the token file. Recheck contrast after any token change: 4.5:1 for text, 3:1 for icons, dots and control borders.

## 3. Type, space, shape

- Figtree, self-hosted (works with a strict CSP). Weights 400, 600, 800.
- Sizes: 14, 16, 20, 32 px. Inputs are at least 16 px so iOS does not zoom.
- Sentence case. Usernames 600; truncate with an ellipsis.
- Spacing: 4, 8, 12, 16, 24, 32.
- Radius: 8 for images, 16 for panels and bubbles, full for pills and avatars.
- Touch targets 44 px minimum.

## 4. Layout

```
Welcome            Users / Inbox        Chat
+--------------+   +--------------+    +--------------+
| Welcome      |   |[Users 95][Inbox 8]| < o name  ...|
| Age          |   |+------------+|    | flag gender  |
| Username     |   || All  M  F  ||    |--------------|
| Gender (o)( )|   || o (name  .)||    |  their msg   |
| Country flag |   || o (name  .)||    |      my msg  |
| [ ] I am 18+ |   || o (name  .)||    |--------------|
| [Start chat] |   |+------------+|    | [img][type][>]|
+--------------+   +--------------+    +--------------+
```

- Up to 899 px: one column. Chat covers the tabs and has a back button.
- From 900 px: list panel 360 px on the left, chat on the right. Max width 1200 px.
- Welcome: one column, max 400 px, left aligned.
- Use `100dvh` and `env(safe-area-inset-*)`. The composer stays above the keyboard.
- Chat header: Report stays visible. Add user sits beside it. Block, mute, clear and theme go in Settings.

## 5. Components

| Component | Spec | States |
|---|---|---|
| Button | pill, 48 px, `--action` fill | hover, pressed, focus, disabled, busy |
| TextField | visible label above, 1 px `--line` | focus, error with message |
| GenderRadio | two segmented options | none, selected, focus |
| TopTabs | Users with online count, Inbox with unread badge | active filled, inactive outlined |
| GenderFilter | All, Male, Female | selected underlined |
| PersonRow | avatar 48, row pill 56, name, presence, flag, gender icon | pressed, focus, unread |
| PresenceDot | online solid; offline hollow ring; plus screen-reader text | online, offline |
| Bubble | mine `--action`, theirs `--surface`, max 80% | sending, sent, read, failed |
| ImageBubble | received images blurred until tapped | uploading, checking, shown, rejected |
| Composer | image button, growing input (max 5 lines), send | empty (send disabled), offline |
| Sheet | bottom sheet on mobile, dialog on desktop | traps focus, Esc closes |
| Skeleton | `--surface` blocks matching final size | static if reduced motion |
| Toast / Banner | one at a time, `aria-live="polite"` | info, error |

## 6. Flows

1. Welcome: enter age and gender (username optional), accept 18+ and terms, Start chat, Users.
2. Users: tap a row, Chat. Back returns to the same scroll position.
3. Report: Report, choose reason, optional note, "Send report", toast "Report sent", offer Block.
4. Connection lost: banner "Reconnecting", keep typed text, resend on user tap.

## 7. Copy

| Place | Text |
|---|---|
| Primary button | Start chatting |
| Under age | You must be 18 or older to use StrangerChat. |
| Username taken | That username is in use. Try another. |
| No users | No one is online yet. Check back in a minute. |
| Empty inbox | No chats yet. Pick someone from Users. |
| Failed message | Not sent. Tap to retry. |

## 8. Motion

Motion answers an action: sheet slides up (200 ms), button press (120 ms), new bubble fades in (120 ms). No looping or background effects. Respect `prefers-reduced-motion`.

## 9. Accessibility

- Visible focus: 2 px outline in `--text`, offset 2 px. On panels use `--on-panel`.
- Meaning never relies on colour alone: gender has symbol and label, presence has shape.
- Every icon button has an accessible name.
- Flags are SVG with the country name as alt text.
- Test at 320 px width and 200% zoom.

## 10. Build order and checks

Tokens, primitives, Welcome, PersonRow and lists, Chat, sheets, desktop layout.

Before finishing a screen: both themes, 320 px and 1200 px, keyboard only, loading, empty and error states.
