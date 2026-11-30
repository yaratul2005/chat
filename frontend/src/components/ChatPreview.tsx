import { useEffect, useRef, useState } from 'react';

export interface ChatMessage {
  id: string;
  sender: 'system' | 'you' | 'stranger';
  text: string;
}

interface ChatPreviewProps {
  selectedTopics: string[];
  matchTrigger: number;
  backendOnline: boolean;
}

type ServerEvent =
  | { type: 'queued'; position: number; online_users: number }
  | { type: 'matched'; session_id: string; common_interests: string[] }
  | { type: 'message'; from: 'stranger'; text: string; ts: number }
  | { type: 'typing'; is_typing: boolean }
  | { type: 'stranger_left' }
  | { type: 'pong' };

const SAMPLE_REPLIES = [
  'Hey! Cool to meet someone on strangerchat.help — how is your day going?',
  'Whoa, that was an instant match. Are you building something in Rust?',
  'Dark & white UI feels super clean. Where are you chatting from?',
  'Totally agree. Zero-account anonymous chat is rare done right.',
];

export function ChatPreview({
  selectedTopics,
  matchTrigger,
  backendOnline,
}: ChatPreviewProps) {
  const [status, setStatus] = useState<'idle' | 'matching' | 'connected'>(
    backendOnline ? 'matching' : 'connected'
  );
  const [messages, setMessages] = useState<ChatMessage[]>(
    backendOnline
      ? [{ id: 'sys-init', sender: 'system', text: 'Connecting to Rust matchmaker...' }]
      : [
          {
            id: 'sys-1',
            sender: 'system',
            text: 'Development Homepage Sandbox — connected to Stranger #4092',
          },
          {
            id: 'str-1',
            sender: 'stranger',
            text: 'Hey! Welcome to the strangerchat.help dev preview. Try sending a message or hit Next.',
          },
        ]
  );
  const [draft, setDraft] = useState('');
  const [strangerTyping, setStrangerTyping] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const topicsRef = useRef(selectedTopics);
  topicsRef.current = selectedTopics;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, strangerTyping]);

  // Connect to live Rust WebSocket when backend is online
  useEffect(() => {
    if (!backendOnline) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus('matching');
      setMessages([
        {
          id: `sys-open-${Date.now()}`,
          sender: 'system',
          text: 'Connected to Rust engine. Finding a stranger...',
        },
      ]);
      ws.send(
        JSON.stringify({
          type: 'find_match',
          interests: topicsRef.current,
        })
      );
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as ServerEvent;
        if (data.type === 'queued') {
          setStatus('matching');
          setStrangerTyping(false);
          setMessages([
            {
              id: `sys-q-${Date.now()}`,
              sender: 'system',
              text: `In queue (#${data.position}) — ${data.online_users} online`,
            },
          ]);
        } else if (data.type === 'matched') {
          setStatus('connected');
          setStrangerTyping(false);
          const shared =
            data.common_interests.length > 0
              ? ` • Shared: ${data.common_interests.join(', ')}`
              : '';
          setMessages([
            {
              id: `sys-m-${Date.now()}`,
              sender: 'system',
              text: `Connected with a Stranger${shared}`,
            },
          ]);
        } else if (data.type === 'message') {
          setStrangerTyping(false);
          setMessages((prev) => [
            ...prev,
            { id: `str-${Date.now()}-${Math.random()}`, sender: 'stranger', text: data.text },
          ]);
        } else if (data.type === 'typing') {
          setStrangerTyping(data.is_typing);
        } else if (data.type === 'stranger_left') {
          setStatus('idle');
          setStrangerTyping(false);
          setMessages((prev) => [
            ...prev,
            {
              id: `sys-left-${Date.now()}`,
              sender: 'system',
              text: 'Stranger disconnected. Click Next to match again.',
            },
          ]);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onclose = () => {
      wsRef.current = null;
      setStatus('idle');
      setMessages((prev) => [
        ...prev,
        {
          id: `sys-closed-${Date.now()}`,
          sender: 'system',
          text: 'Connection closed. Refresh or click Next to reconnect.',
        },
      ]);
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [backendOnline]);

  useEffect(() => {
    if (matchTrigger > 0) {
      handleNextStranger();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchTrigger]);

  function handleNextStranger() {
    setStrangerTyping(false);

    if (backendOnline) {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        setStatus('matching');
        setMessages([
          {
            id: `sys-skip-${Date.now()}`,
            sender: 'system',
            text: 'Finding a new stranger...',
          },
        ]);
        ws.send(JSON.stringify({ type: 'skip' }));
      }
      return;
    }

    // Local dev sandbox fallback
    setStatus('matching');
    const topicText =
      selectedTopics.length > 0
        ? ` matching on [${selectedTopics.join(', ')}]`
        : '';
    setMessages([
      {
        id: `sys-${Date.now()}`,
        sender: 'system',
        text: `Searching Rust queue${topicText}...`,
      },
    ]);

    window.setTimeout(() => {
      const code = Math.floor(1000 + Math.random() * 9000);
      setStatus('connected');
      setMessages([
        {
          id: `sys-conn-${Date.now()}`,
          sender: 'system',
          text: `Connected with Stranger #${code}`,
        },
        {
          id: `str-hello-${Date.now()}`,
          sender: 'stranger',
          text: SAMPLE_REPLIES[Math.floor(Math.random() * SAMPLE_REPLIES.length)],
        },
      ]);
    }, 550);
  }

  function handleInputChange(value: string) {
    setDraft(value);
    if (!backendOnline || status !== 'connected') return;

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'typing', is_typing: value.length > 0 }));
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
      }
      typingTimerRef.current = window.setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'typing', is_typing: false }));
        }
      }, 1500);
    }
  }

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || status !== 'connected') return;

    setMessages((prev) => [
      ...prev,
      { id: `you-${Date.now()}`, sender: 'you', text: trimmed },
    ]);
    setDraft('');

    if (backendOnline) {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'typing', is_typing: false }));
        ws.send(JSON.stringify({ type: 'message', text: trimmed }));
      }
      return;
    }

    // Local dev sandbox reply
    setStrangerTyping(true);
    window.setTimeout(() => {
      setStrangerTyping(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `str-${Date.now()}`,
          sender: 'stranger',
          text: SAMPLE_REPLIES[Math.floor(Math.random() * SAMPLE_REPLIES.length)],
        },
      ]);
    }, 700);
  }

  return (
    <section className="chat-card" aria-label="Live stranger chat preview">
      <div className="chat-card-header">
        <div className="chat-peer">
          <span
            className="pulse-dot"
            style={{
              background:
                status === 'connected' ? 'var(--accent-lime)' : 'var(--accent-cyan)',
            }}
          />
          <span>
            {status === 'matching'
              ? 'Finding Stranger...'
              : status === 'connected'
                ? 'Stranger Connected'
                : 'Disconnected'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="chat-mode-tag">
            {backendOnline ? 'WS /ws' : 'LOCAL DEV'}
          </span>
          <button
            type="button"
            className="btn btn-danger"
            style={{ padding: '0.38rem 0.85rem', fontSize: '0.8rem' }}
            onClick={handleNextStranger}
          >
            Next ↻
          </button>
        </div>
      </div>

      <div className="chat-messages">
        {messages.map((msg) =>
          msg.sender === 'system' ? (
            <div key={msg.id} className="msg-system">
              {msg.text}
            </div>
          ) : (
            <div key={msg.id} className={`msg-bubble ${msg.sender}`}>
              {msg.text}
            </div>
          )
        )}
        {strangerTyping && (
          <div className="msg-system">Stranger is typing...</div>
        )}
        <div ref={bottomRef} />
      </div>

      <form className="chat-input-bar" onSubmit={handleSend}>
        <input
          type="text"
          className="chat-input"
          placeholder={
            status === 'connected'
              ? 'Type a message to stranger...'
              : 'Waiting for match...'
          }
          value={draft}
          onChange={(e) => handleInputChange(e.target.value)}
          disabled={status !== 'connected'}
          aria-label="Message input"
        />
        <button
          type="submit"
          className="btn btn-white"
          style={{ padding: '0.6rem 1.15rem', fontSize: '0.88rem' }}
          disabled={status !== 'connected'}
        >
          Send
        </button>
      </form>
    </section>
  );
}
