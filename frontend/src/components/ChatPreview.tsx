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
  const [status, setStatus] = useState<'idle' | 'matching' | 'connected'>('connected');
  const [messages, setMessages] = useState<ChatMessage[]>([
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
  ]);
  const [draft, setDraft] = useState('');
  const [strangerTyping, setStrangerTyping] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, strangerTyping]);

  useEffect(() => {
    if (matchTrigger > 0) {
      handleNextStranger();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchTrigger]);

  function handleNextStranger() {
    setStatus('matching');
    setStrangerTyping(false);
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

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || status !== 'connected') return;

    setMessages((prev) => [
      ...prev,
      { id: `you-${Date.now()}`, sender: 'you', text: trimmed },
    ]);
    setDraft('');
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
            {status === 'matching' ? 'Finding Stranger...' : 'Stranger Connected'}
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
          onChange={(e) => setDraft(e.target.value)}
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
