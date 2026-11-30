---
name: strangerchat-user-flows
description: Complete user journey maps, chat session state machine, interaction flows, error paths, and UI state transitions for strangerchat.help. Read this before designing any screen, writing any frontend state logic, or modifying the WebSocket protocol.
---

# strangerchat.help — User Flows & State Machine

## Core User Journey

```
Land on strangerchat.help
        │
        ▼
[ Homepage Hero ]
  - See brand headline & live stats
  - (Optional) select interest tags
        │
        ├──── [ Click "Match with a Stranger" / "Start Chat" ]
        │
        ▼
[ MATCHING STATE ]
  Chat card shows: "Finding Stranger..."
  Cyan pulse dot animating
  WS sends → { type: "find_match", interests: [...] }
  Rust queues client, sends back → { type: "queued", position: N, online_users: M }
        │
        ├──── If no peer found immediately → show queue position message
        │
        ▼
[ CONNECTED STATE ]
  WS receives → { type: "matched", session_id, common_interests }
  Lime pulse dot starts
  System message: "Connected with Stranger #XXXX"
  Optional: show shared interests badge
        │
        ├──── User types → fires typing indicator
        ├──── User sends message → bubble appears instantly (optimistic)
        ├──── Stranger replies → bubble appears on left
        ├──── Stranger types → "Stranger is typing..." system message
        │
        ├──── [ Click "Next ↻" ]
        │        │
        │        ▼
        │   WS sends → { type: "skip" }
        │   Rust notifies stranger → { type: "stranger_left" }
        │   Re-enters MATCHING STATE
        │
        ├──── [ Stranger disconnects ]
        │        │
        │        ▼
        │   WS receives → { type: "stranger_left" }
        │   Shows system message: "Stranger disconnected."
        │   Button label stays "Next ↻" to re-enter queue
        │   Status → IDLE
        │
        └──── [ Browser tab closes / navigates away ]
                 │
                 ▼
            WS onclose fires
            Rust cleans up: removes from pairs + waiting queue
            Notifies stranger → { type: "stranger_left" }
```

---

## Chat Session State Machine

The frontend maintains a single `status` variable with 3 states:

```
                     ┌─────────────────────────────┐
                     │            IDLE             │
                     │  (no connection, no match)  │
                     └──────────────┬──────────────┘
                                    │
                           user clicks "Start Chat"
                           or "Match with a Stranger"
                                    │
                                    ▼
                     ┌─────────────────────────────┐
              ┌─────▶│          MATCHING           │◀─────────┐
              │      │  (queued, seeking a peer)   │          │
              │      └──────────────┬──────────────┘          │
              │                     │                          │
              │            WS: { type: "matched" }             │
              │                     │                          │
              │                     ▼                          │
              │      ┌─────────────────────────────┐          │
              │      │         CONNECTED           │          │
              │      │   (live 1-to-1 session)     │          │
              │      └──────────────┬──────────────┘          │
              │                     │                          │
              │        ┌────────────┴────────────┐            │
              │        │                         │            │
              │   user clicks              stranger leaves    │
              │    "Next ↻"            or WS closes          │
              │        │                         │            │
              │        ▼                         ▼            │
              └──── MATCHING               IDLE ─────────────┘
                                          (show "Stranger
                                          disconnected" message)
```

### State Definitions

**`idle`**
- Pulse dot: Coral
- Input: disabled
- Input placeholder: "Waiting for match..."
- Next button: enabled (lets user re-enter queue)

**`matching`**
- Pulse dot: Cyan (animated fast)
- Input: disabled
- Input placeholder: "Waiting for match..."
- System message in chat area: "Searching Rust queue..." or "In queue (#N) — M online"
- Next button: enabled (allows cancelling queue to restart)

**`connected`**
- Pulse dot: Lime (animated slow)
- Input: enabled
- Input placeholder: "Type a message to stranger..."
- Next button: enabled (skip to next)

---

## Interaction: Sending a Message

```
User types in input field
        │
        ├─── Keystroke fires → WS sends { type: "typing", is_typing: true }
        │                      (debounced: cancel if keystroke within 1500ms)
        │
User presses Enter or clicks "Send"
        │
        ├─── Trim whitespace. If empty → no-op.
        │
        ├─── Append bubble to local messages immediately (optimistic UI)
        │    sender: "you", text: trimmedText
        │
        ├─── Send WS { type: "typing", is_typing: false }
        ├─── Send WS { type: "message", text: trimmedText }
        │
        ├─── Clear input field
        │
        └─── Auto-scroll to bottom
```

---

## Interaction: Receiving a Message

```
WS onmessage fires
        │
        ├─── { type: "message", from: "stranger", text, ts }
        │       → Clear strangerTyping indicator
        │       → Append bubble: sender "stranger"
        │       → Auto-scroll to bottom
        │
        ├─── { type: "typing", is_typing: true }
        │       → Set strangerTyping = true
        │       → Show "Stranger is typing..." system message
        │
        ├─── { type: "typing", is_typing: false }
        │       → Set strangerTyping = false
        │       → Hide typing indicator
        │
        ├─── { type: "queued", position, online_users }
        │       → Update status = "matching"
        │       → System message: "In queue (#N) — M online"
        │
        ├─── { type: "matched", session_id, common_interests }
        │       → Update status = "connected"
        │       → System message: "Connected with a Stranger"
        │       → If common_interests.length > 0: append "• Shared: X, Y"
        │
        ├─── { type: "stranger_left" }
        │       → Set status = "idle"
        │       → Clear strangerTyping
        │       → System message: "Stranger disconnected. Click Next to match again."
        │
        └─── { type: "pong" }
                → No-op (keepalive confirmation)
```

---

## Dev Sandbox Fallback Flow

When the Rust backend is **offline** (i.e. `/health` check fails), the frontend runs a local simulation:

```
App loads → fetch('/health') fails → backendOnline = false

Chat card initialises with:
  status = "connected"
  messages = [
    system: "Development Homepage Sandbox — connected to Stranger #4092"
    stranger: "Hey! Welcome to the strangerchat.help dev preview..."
  ]

User clicks "Next ↻":
  status = "matching"
  system: "Searching Rust queue [on topics]..."
  setTimeout(550ms):
    status = "connected"
    system: "Connected with Stranger #XXXX"
    stranger: <random sample reply>

User sends a message:
  Bubble appended immediately
  strangerTyping = true
  setTimeout(700ms):
    strangerTyping = false
    stranger: <random sample reply>
```

The sandbox allows full UI development and homepage demonstration with zero infrastructure dependency.

---

## Interest Tag Matching Flow (Frontend → Backend)

```
User selects interest chips (e.g. ["Rust & Systems", "Music"])
        │
User clicks "Match"
        │
        ▼
WS sends: { type: "find_match", interests: ["Rust & Systems", "Music"] }
        │
        ▼
Rust matchmaker:
  1. Store interests on ClientEntry
  2. Scan waiting queue for peer with any overlapping interest (case-insensitive)
  3. If overlap found → prioritise that peer
  4. Else → take first FIFO peer in queue
  5. If queue empty → push self to waiting queue
        │
        ▼
On match: both peers receive:
  { type: "matched", session_id: "sc-A-B", common_interests: ["Rust & Systems"] }
        │
        ▼
Frontend shows shared interests in the system message if common_interests.length > 0
```

---

## Error & Edge Cases

| Scenario | UI Response |
|---|---|
| WS connect fails (network error) | `onclose` fires → status = "idle" → system message "Connection closed. Refresh or click Next." |
| Message send while disconnected | Blocked — input is disabled in non-connected states |
| Empty message sent | Trimmed, length check → no-op, no WS send |
| Stranger leaves mid-typing | `stranger_left` clears typing indicator and sets status idle |
| Tab hidden / phone locked | WS stays open (browser keeps WS alive); no special handling needed |
| Both users click Next simultaneously | Each gets `stranger_left`, each re-queues independently |
| Long message (>2000 chars) | Backend clips to 2000 chars via `chars().take(2000)` before forwarding |
