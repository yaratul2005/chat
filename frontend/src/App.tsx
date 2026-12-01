import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';

type Gender = 'Male' | 'Female';
type Message = { id: number; text: string; from: 'me' | 'them' | 'system'; time: string; read?: boolean };
type Person = {
  id: number; name: string; age: number; gender: Gender; country: string; countryCode: string;
  online: boolean; color: string; interests: string[]; lastSeen: string; unread: number;
  messages: Message[];
};

const initialPeople: Person[] = [
  { id: 1, name: 'Maya', age: 24, gender: 'Female', country: 'Bangladesh', countryCode: 'BD', online: true, color: 'rose', interests: ['Music', 'Art', 'Late-night chats'], lastSeen: 'Active now', unread: 2, messages: [
    { id: 11, text: 'Hey! How is your evening going?', from: 'them', time: '9:14 PM' },
    { id: 12, text: 'Pretty good, just winding down. You?', from: 'me', time: '9:15 PM', read: true },
    { id: 13, text: 'Same here. I just found a new playlist I love 🎧', from: 'them', time: '9:17 PM' },
  ] },
  { id: 2, name: 'Noah', age: 27, gender: 'Male', country: 'United States', countryCode: 'US', online: true, color: 'blue', interests: ['Film', 'Coffee', 'Travel'], lastSeen: 'Active now', unread: 0, messages: [
    { id: 21, text: 'Have you seen anything good lately?', from: 'them', time: '8:42 PM' },
    { id: 22, text: 'I watched a great documentary last night.', from: 'me', time: '8:46 PM', read: true },
  ] },
  { id: 3, name: 'Sofia', age: 22, gender: 'Female', country: 'Portugal', countryCode: 'PT', online: true, color: 'lilac', interests: ['Photography', 'Books'], lastSeen: 'Active now', unread: 0, messages: [
    { id: 31, text: 'I love this little corner of the internet.', from: 'them', time: '8:30 PM' },
  ] },
  { id: 4, name: 'Ethan', age: 25, gender: 'Male', country: 'Canada', countryCode: 'CA', online: false, color: 'green', interests: ['Gaming', 'Music'], lastSeen: '12 min ago', unread: 0, messages: [
    { id: 41, text: 'That sounds like a plan!', from: 'them', time: 'Yesterday' },
  ] },
  { id: 5, name: 'Amara', age: 23, gender: 'Female', country: 'Nigeria', countryCode: 'NG', online: true, color: 'amber', interests: ['Cooking', 'Design'], lastSeen: 'Active now', unread: 0, messages: [] },
  { id: 6, name: 'Leo', age: 29, gender: 'Male', country: 'Japan', countryCode: 'JP', online: false, color: 'slate', interests: ['Running', 'Travel'], lastSeen: '1 hr ago', unread: 0, messages: [] },
];

const matchInterests = ['Music', 'Gaming', 'Tech', 'Books', 'Travel'];
type MatchmakerEvent =
  | { type: 'queued'; position: number; online_users: number }
  | { type: 'matched'; session_id: string; common_interests: string[] }
  | { type: 'message'; from: 'stranger'; text: string; ts: number }
  | { type: 'typing'; is_typing: boolean }
  | { type: 'stranger_left' }
  | { type: 'pong' };

function formatTimestamp(timestamp?: number) {
  const date = timestamp ? new Date(timestamp * 1000) : new Date();
  return new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).format(date);
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5 8 8 0 0 1-3.7-.9L4 20l1.4-4.1A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01"/></>,
    people: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></>,
    moon: <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/>,
    send: <><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></>,
    flag: <><path d="M4 22V4m0 0c5-4 9 4 15 0v11c-6 4-10-4-15 0"/></>,
    more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    back: <><path d="m15 18-6-6 6-6"/><path d="M9 12h12"/></>,
    close: <><path d="m18 6-12 12M6 6l12 12"/></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></>,
    smile: <><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/></>,
    image: <><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function Avatar({ person, small = false }: { person: Pick<Person, 'name' | 'color' | 'online'>; small?: boolean }) {
  return <span className={`avatar avatar-${person.color}${small ? ' avatar-small' : ''}`} aria-hidden="true">{person.name.slice(0, 1)}{!small && <i className={person.online ? 'presence online' : 'presence'} />}</span>;
}

function PersonRow({ person, active, onClick, showPreview = false }: { person: Person; active: boolean; onClick: () => void; showPreview?: boolean }) {
  const latest = person.messages.at(-1);
  return <button className={`person-row${active ? ' selected' : ''}`} onClick={onClick} aria-pressed={active}>
    <Avatar person={person} />
    <span className="person-copy"><span className="person-line"><strong>{person.name}</strong><span className="person-age">{person.age}</span></span>
      <span className="person-subline">{showPreview && latest ? latest.text : <><span className="person-country" title={person.country}>{person.country}</span><span className={`gender-mark ${person.gender === 'Male' ? 'gender-male' : 'gender-female'}`} aria-label={person.gender}>{person.gender === 'Male' ? '♂' : '♀'}</span><span className={person.online ? 'presence-label is-online' : 'presence-label'}>{person.online ? 'Online' : person.lastSeen}</span></>}</span>
    </span>
    {person.unread > 0 && <span className="unread-count" aria-label={`${person.unread} unread messages`}>{person.unread}</span>}
    {showPreview && <span className="row-time">{latest?.time}</span>}
  </button>;
}

export function App() {
  const [people, setPeople] = useState(initialPeople);
  const [activeId, setActiveId] = useState(1);
  const [randomMode, setRandomMode] = useState(false);
  const [randomStatus, setRandomStatus] = useState<'idle' | 'connecting' | 'queued' | 'matched' | 'disconnected'>('idle');
  const [queuePosition, setQueuePosition] = useState(0);
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const [randomMessages, setRandomMessages] = useState<Message[]>([]);
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [strangerTyping, setStrangerTyping] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const [section, setSection] = useState<'people' | 'inbox'>('people');
  const [filter, setFilter] = useState<'All' | Gender>('All');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('strangerchat-theme') === 'dark' || (!localStorage.getItem('strangerchat-theme') && window.matchMedia('(prefers-color-scheme: dark)').matches));
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);
  const [profileOpen, setProfileOpen] = useState(() => !localStorage.getItem('strangerchat-profile'));
  const [profileName, setProfileName] = useState(() => localStorage.getItem('strangerchat-profile') ?? '');
  const [profileAge, setProfileAge] = useState(() => localStorage.getItem('strangerchat-profile-age') ?? '');
  const [profileGender, setProfileGender] = useState<Gender | ''>(() => {
    const saved = localStorage.getItem('strangerchat-profile-gender');
    return saved === 'Female' || saved === 'Male' ? saved : '';
  });
  const [notice, setNotice] = useState('');
  const [filterInbox, setFilterInbox] = useState(false);

  useEffect(() => {
    let active = true;
    const loadHealth = () => fetch('/health')
      .then((response) => response.ok ? response.json() as Promise<{ online_users: number }> : null)
      .then((health) => { if (active && health) setOnlineCount(health.online_users); })
      .catch(() => { if (active) setOnlineCount(null); });
    void loadHealth();
    const interval = window.setInterval(loadHealth, 15000);
    return () => { active = false; window.clearInterval(interval); };
  }, []);

  useEffect(() => () => {
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    socketRef.current?.close();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('strangerchat-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectedPerson = people.find((person) => person.id === activeId) ?? people[0] ?? initialPeople[0];
  const activePerson: Person = randomMode ? {
    id: -1, name: 'Stranger', age: 0, gender: 'Female', country: 'Somewhere', countryCode: '—',
    online: randomStatus === 'matched', color: 'slate', interests: [], lastSeen: '', unread: 0, messages: randomMessages,
  } : selectedPerson;
  const unreadTotal = people.reduce((sum, person) => sum + person.unread, 0);
  const visiblePeople = useMemo(() => people.filter((person) => {
    const matchesGender = filter === 'All' || person.gender === filter;
    const matchesQuery = `${person.name} ${person.country} ${person.interests.join(' ')}`.toLowerCase().includes(query.toLowerCase());
    const matchesInbox = !filterInbox || person.messages.length > 0;
    return matchesGender && matchesQuery && matchesInbox;
  }), [filter, filterInbox, people, query]);

  function openConversation(person: Person) {
    setRandomMode(false);
    socketRef.current?.close();
    socketRef.current = null;
    setActiveId(person.id);
    setMobileChatOpen(true);
    setPeople((current) => current.map((entry) => entry.id === person.id ? { ...entry, unread: 0 } : entry));
  }

  function sendMessage(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    if (randomMode) {
      const socket = socketRef.current;
      if (randomStatus !== 'matched' || socket?.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ type: 'typing', is_typing: false }));
      socket.send(JSON.stringify({ type: 'message', text }));
      setRandomMessages((current) => [...current, { id: Date.now(), text, from: 'me', time: formatTimestamp() }]);
      setDraft('');
      setStrangerTyping(false);
      return;
    }
    setPeople((current) => current.map((person) => person.id === activeId ? { ...person, messages: [...person.messages, { id: Date.now(), text, from: 'me', time: new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).format(new Date()), read: false }] } : person));
    setDraft('');
  }

  function handleComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); }
  }

  function startRandomChat() {
    setRandomMode(true);
    setMobileChatOpen(true);
    setDraft('');
    setStrangerTyping(false);
    setQueuePosition(0);
    setRandomMessages([{ id: Date.now(), text: 'Connecting to the matchmaker…', from: 'system', time: '' }]);
    setRandomStatus('connecting');
    socketRef.current?.close();
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${scheme}//${window.location.host}/ws`);
    socketRef.current = socket;
    socket.onopen = () => {
      if (socketRef.current !== socket) return;
      setRandomStatus('queued');
      setRandomMessages([{ id: Date.now(), text: 'Connected. Looking for someone to talk with…', from: 'system', time: '' }]);
      socket.send(JSON.stringify({ type: 'find_match', interests: selectedInterests }));
    };
    socket.onmessage = (frame) => {
      if (socketRef.current !== socket) return;
      try {
        const data = JSON.parse(frame.data) as MatchmakerEvent;
        if (data.type === 'queued') {
          setQueuePosition(data.position);
          setOnlineCount(data.online_users);
          setRandomStatus('queued');
          setRandomMessages([{ id: Date.now(), text: data.online_users <= 1 ? 'You’re first in line. Keep this window open while we wait for someone to join.' : `You’re #${data.position} in line. We’ll connect you as soon as someone is available.`, from: 'system', time: '' }]);
        } else if (data.type === 'matched') {
          setRandomStatus('matched');
          setQueuePosition(0);
          setStrangerTyping(false);
          setRandomMessages([{ id: Date.now(), text: data.common_interests.length ? `You’re connected. You both like ${data.common_interests.join(', ')}.` : 'You’re connected. Say hello whenever you’re ready.', from: 'system', time: '' }]);
        } else if (data.type === 'message') {
          setStrangerTyping(false);
          setRandomMessages((current) => [...current, { id: Date.now() + Math.random(), text: data.text, from: 'them', time: formatTimestamp(data.ts) }]);
        } else if (data.type === 'typing') {
          setStrangerTyping(data.is_typing);
        } else if (data.type === 'stranger_left') {
          setRandomStatus('disconnected');
          setStrangerTyping(false);
          setRandomMessages((current) => [...current, { id: Date.now(), text: 'The other person left the chat. Find someone new when you’re ready.', from: 'system', time: '' }]);
        }
      } catch {
        setNotice('The chat server sent a message the app could not read.');
      }
    };
    socket.onerror = () => {
      if (socketRef.current !== socket) return;
      setRandomStatus('disconnected');
      setRandomMessages([{ id: Date.now(), text: 'We couldn’t connect to the chat server. Please try again in a moment.', from: 'system', time: '' }]);
    };
    socket.onclose = () => {
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      setRandomStatus((current) => current === 'matched' || current === 'queued' || current === 'connecting' ? 'disconnected' : current);
    };
  }

  function skipRandomChat() {
    const socket = socketRef.current;
    if (socket?.readyState !== WebSocket.OPEN) {
      startRandomChat();
      return;
    }
    setRandomStatus('queued');
    setQueuePosition(0);
    setStrangerTyping(false);
    setRandomMessages([{ id: Date.now(), text: 'Finding someone new…', from: 'system', time: '' }]);
    socket.send(JSON.stringify({ type: 'skip' }));
  }

  function updateDraft(value: string) {
    setDraft(value);
    const socket = socketRef.current;
    if (!randomMode || randomStatus !== 'matched' || socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'typing', is_typing: value.length > 0 }));
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'typing', is_typing: false }));
    }, 1500);
  }

  function startProfile(event: FormEvent) {
    event.preventDefault();
    const name = profileName.trim();
    if (!name) return;
    localStorage.setItem('strangerchat-profile', name);
    localStorage.setItem('strangerchat-profile-age', profileAge);
    localStorage.setItem('strangerchat-profile-gender', profileGender);
    setProfileName(name);
    setProfileOpen(false);
    setNotice(`Welcome, ${name}`);
  }

  return <div className="app-shell">
    <aside className="rail" aria-label="Main navigation">
      <a className="brand-mark" href="#home" aria-label="StrangerChat home"><Icon name="chat" size={22} /></a>
      <nav className="rail-nav">
        <button className={`rail-button${section === 'people' ? ' rail-active' : ''}`} onClick={() => { setSection('people'); setFilterInbox(false); }} aria-label="Discover people" aria-current={section === 'people' ? 'page' : undefined}><Icon name="people" /><span>Discover</span></button>
        <button className="rail-button mobile-random" onClick={startRandomChat} aria-label="Start a random chat"><Icon name="chat" /><span>Chat</span></button>
        <button className={`rail-button${section === 'inbox' ? ' rail-active' : ''}`} onClick={() => { setSection('inbox'); setFilterInbox(true); }} aria-label="Open inbox" aria-current={section === 'inbox' ? 'page' : undefined}><Icon name="chat" /><span>Inbox</span>{unreadTotal > 0 && <i className="rail-badge" />}</button>
      </nav>
      <div className="rail-bottom">
        <button className="rail-button theme-button" onClick={() => setDark((value) => !value)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={dark ? 'sun' : 'moon'} /><span>Theme</span></button>
        <button className="profile-avatar" onClick={() => setProfileOpen(true)} aria-label="Edit your profile">{profileName ? profileName[0].toUpperCase() : 'Y'}</button>
      </div>
    </aside>

    <main className="workspace" id="home">
      <section className={`directory${mobileChatOpen ? ' directory-hidden' : ''}`} aria-label={section === 'people' ? 'People' : 'Inbox'}>
        <div className="directory-tools">
          <div className="directory-heading"><div><span className="eyebrow">A little less alone</span><h1>{section === 'people' ? 'People' : 'Inbox'}<span className={`online-total${onlineCount === null ? ' server-offline' : ''}`}><i />{onlineCount === null ? 'Server offline' : `${onlineCount} connected`}</span></h1></div><div className="mobile-header-actions"><button className="icon-button mobile-theme" onClick={() => setDark((value) => !value)} aria-label="Toggle theme"><Icon name={dark ? 'sun' : 'moon'} /></button><button className="profile-avatar mobile-profile" onClick={() => setProfileOpen(true)} aria-label="Edit your profile">{profileName ? profileName[0].toUpperCase() : 'Y'}</button></div></div>
          <p>{section === 'people' ? 'Sample profiles to explore, plus a live random chat.' : 'Preview conversations. Live chat is one-to-one and anonymous.'}</p>
          <button className="random-start-button" onClick={startRandomChat}><Icon name="people" size={17} /><span>Start a random chat</span><span className="random-arrow">→</span></button>
          <div className="interest-picker"><span>Match by interest</span><div>{matchInterests.map((interest) => <button key={interest} className={selectedInterests.includes(interest) ? 'interest-selected' : ''} aria-pressed={selectedInterests.includes(interest)} onClick={() => setSelectedInterests((current) => current.includes(interest) ? current.filter((item) => item !== interest) : [...current, interest])}>{interest}</button>)}</div></div>
          <label className="search-box"><Icon name="search" size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search people" aria-label="Search people" />{query && <button onClick={() => setQuery('')} aria-label="Clear search"><Icon name="close" size={16} /></button>}<kbd>/</kbd></label>
        </div>
        <header className="directory-header">
          <div className="directory-tabs"><button className={!filterInbox ? 'tab-active' : ''} onClick={() => { setFilterInbox(false); setSection('people'); }}>Users <span>{people.length}</span></button><button className={filterInbox ? 'tab-active' : ''} onClick={() => { setFilterInbox(true); setSection('inbox'); }}>Inbox <span>{unreadTotal}</span></button></div>
        </header>
        <div className="filter-row" aria-label="Filter by gender">{(['All', 'Female', 'Male'] as const).map((value) => <button key={value} className={filter === value ? 'filter-active' : ''} onClick={() => setFilter(value)}>{value}</button>)}</div>
        <div className="people-list" role="list" aria-label={filterInbox ? 'Conversations' : 'Available people'}>
          {visiblePeople.length ? visiblePeople.map((person) => <PersonRow key={person.id} person={person} active={activeId === person.id} onClick={() => openConversation(person)} showPreview={filterInbox} />) : <div className="empty-list"><span className="empty-icon"><Icon name="search" /></span><strong>No one found</strong><p>Try another name or filter.</p><button onClick={() => { setQuery(''); setFilter('All'); }}>Clear filters</button></div>}
        </div>
        <footer className="directory-footer"><span><Icon name="shield" size={15} /> Your safety comes first</span><button onClick={() => setNotice('You are chatting anonymously. Be kind and look out for each other.')}>Safety tips</button></footer>
      </section>

      <section className={`conversation${mobileChatOpen ? ' conversation-mobile-open' : ''}`} aria-label="Conversation">
        <header className="conversation-header">
          <button className="icon-button back-button" onClick={() => setMobileChatOpen(false)} aria-label="Back to people"><Icon name="back" /></button>
          <Avatar person={activePerson} small />
          <div className="conversation-person"><strong>{randomMode ? 'A stranger' : `${activePerson.name}, ${activePerson.age}`}</strong><span><i className={activePerson.online ? 'presence-mini is-online' : 'presence-mini'} />{randomMode ? randomStatus === 'matched' ? 'Connected' : randomStatus === 'queued' ? queuePosition ? `Waiting · #${queuePosition}` : 'Finding someone' : randomStatus === 'connecting' ? 'Connecting' : 'Disconnected' : activePerson.online ? 'Online now' : activePerson.lastSeen}{!randomMode && <><span className="header-dot">·</span><span className="country-code" title={activePerson.country}>{activePerson.countryCode}</span></>}</span></div>
          <div className="conversation-actions">{randomMode && <button className="safety-action next-action" onClick={skipRandomChat}><span>Next</span><span aria-hidden="true">↻</span></button>}<button className="safety-action" onClick={() => { if (randomMode) { setNotice('Reporting is not connected to the current server yet.'); return; } setReported(false); setReportOpen(true); }}><Icon name="flag" size={17} /><span>Report</span></button>{!randomMode && <button className="icon-button more-button" onClick={() => setNotice('More chat settings are coming soon.')} aria-label="More conversation actions"><Icon name="more" /></button>}</div>
        </header>
        <div className="conversation-context"><span className="context-lock"><Icon name="shield" size={15} /></span><span>{randomMode ? 'Live one-to-one chat. Keep personal details private.' : "You're chatting with someone new. Keep personal details private."}</span><button onClick={() => setNotice('Never share your address, passwords, or financial details with someone you just met.')}>Learn more</button></div>
        <div className="chat-body" aria-live="polite">
          <div className="day-divider"><span />Today<span /></div>
          {(!randomMode || randomStatus === 'matched') && <div className="match-intro"><Avatar person={activePerson} /><div><strong>{randomMode ? 'You’re chatting with a stranger' : `You matched with ${activePerson.name}`}</strong><span>{randomMode ? 'A new conversation, just between you two' : `${activePerson.country} · ${activePerson.interests.slice(0, 2).join(' & ')}`}</span></div></div>}
          {activePerson.messages.map((message) => message.from === 'system' ? <div key={message.id} className="msg-system">{message.text}</div> : <div key={message.id} className={`message-row ${message.from === 'me' ? 'message-mine' : 'message-theirs'}`}>
            {message.from === 'them' && <Avatar person={activePerson} small />}
            <div className="message-content"><div className="message-bubble">{message.text}</div><span className="message-meta">{message.time}{message.from === 'me' && <span className={message.read ? 'message-read' : ''} aria-label={message.read ? 'Read' : 'Sent'}><Icon name="check" size={13} /></span>}</span></div>
          </div>)}
          {strangerTyping && <div className="typing-indicator"><Avatar person={activePerson} small /><span><i /><i /><i /></span><em>Stranger is typing</em></div>}
          {!randomMode && activePerson.messages.length === 0 && <div className="conversation-empty"><span className="empty-icon"><Icon name="chat" /></span><strong>Say hello to {activePerson.name}</strong><p>A simple hello can be the start of a good conversation.</p></div>}
        </div>
        <div className="composer-wrap">
          <div className="composer-suggestions"><span>Try saying</span>{['Hey, how is your day?', 'What are you into?'].map((suggestion) => <button key={suggestion} onClick={() => updateDraft(suggestion)}>{suggestion}</button>)}</div>
          <form className="composer" onSubmit={sendMessage}><button type="button" className="composer-tool" aria-label="Add an image" onClick={() => setNotice('Image sharing will be available when secure uploads are connected.')}><Icon name="image" /></button><textarea value={draft} onChange={(event) => updateDraft(event.target.value)} onKeyDown={handleComposerKey} rows={1} placeholder={randomMode && randomStatus !== 'matched' ? 'Waiting for a match…' : 'Write a message…'} aria-label="Write a message" maxLength={2000} disabled={randomMode && randomStatus !== 'matched'} /><button type="button" className="composer-tool emoji-tool" aria-label="Add an emoji" onClick={() => updateDraft(`${draft}${draft ? ' ' : ''}😊`)}><Icon name="smile" /></button><button type="submit" className="send-button" disabled={!draft.trim() || (randomMode && randomStatus !== 'matched')} aria-label="Send message"><Icon name="send" size={18} /></button></form>
          <p className="composer-hint">Press <kbd>Enter</kbd> to send <span>·</span> <kbd>Shift + Enter</kbd> for a new line</p>
        </div>
      </section>
    </main>

    <footer className="app-footer">
      <a className="footer-brand" href="#home"><span>SC</span><strong>strangerchat.help</strong></a>
      <p>18+ only <span>·</span> Keep personal details private and treat each other with respect.</p>
      <div className="footer-links"><button onClick={() => setNotice('Never share your address, passwords, or financial details with someone you just met.')}>Safety</button><a href="https://github.com/yaratul2005/chat" target="_blank" rel="noreferrer">GitHub ↗</a></div>
    </footer>

    {profileOpen && <div className="modal-backdrop" role="presentation"><section className="modal-card profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title"><button className="modal-close icon-button" aria-label="Close profile setup" onClick={() => { if (localStorage.getItem('strangerchat-profile')) setProfileOpen(false); }}><Icon name="close" /></button><span className="modal-mark"><Icon name="chat" size={24} /></span><span className="eyebrow">Welcome to strangerchat</span><h2 id="profile-title">Good conversations<br />start with hello.</h2><p>Choose a name and we'll find a friendly face to start with. You can stay anonymous.</p><form onSubmit={startProfile}><label className="field-label" htmlFor="profile-name">What should we call you?</label><input className="text-field" id="profile-name" autoComplete="nickname" maxLength={20} value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="Your first name or nickname" required /><div className="profile-fields"><div><label className="field-label" htmlFor="profile-age">Your age</label><input className="text-field" id="profile-age" type="number" inputMode="numeric" min="18" max="99" value={profileAge} onChange={(event) => setProfileAge(event.target.value)} placeholder="18+" required /></div><fieldset className="gender-field"><legend className="field-label">Gender</legend><div className="gender-options">{(['Female', 'Male'] as const).map((gender) => <label key={gender} className={profileGender === gender ? 'gender-selected' : ''}><input type="radio" name="profile-gender" value={gender} checked={profileGender === gender} onChange={() => setProfileGender(gender)} required /><span>{gender}</span></label>)}</div></fieldset></div><label className="age-consent"><input type="checkbox" required /><span>I confirm that I am 18 or older and agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label><button className="primary-button" type="submit">Start chatting <span>→</span></button></form><div className="modal-safety"><Icon name="shield" size={16} /> No account needed. Be kind, stay safe.</div></section></div>}

    {reportOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportOpen(false); }}><section className="modal-card report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title"><button className="modal-close icon-button" aria-label="Close report dialog" onClick={() => setReportOpen(false)}><Icon name="close" /></button>{reported ? <><span className="report-success"><Icon name="check" /></span><span className="eyebrow">Preview only</span><h2 id="report-title">Report not sent</h2><p>This server does not accept reports yet. You can hide this sample profile from your local preview.</p><div className="report-actions"><button className="secondary-button" onClick={() => { const hiddenName = activePerson.name; const nextPerson = people.find((person) => person.id !== activeId); setPeople((current) => current.filter((person) => person.id !== activeId)); if (nextPerson) setActiveId(nextPerson.id); setReportOpen(false); setMobileChatOpen(false); setNotice(`${hiddenName} was hidden from this preview.`); }}>Hide profile</button><button className="primary-button" onClick={() => setReportOpen(false)}>Done</button></div></> : <><span className="modal-mark report-mark"><Icon name="flag" /></span><span className="eyebrow">Help keep this community safe</span><h2 id="report-title">Report {activePerson.name}</h2><p>Choose the reason that best describes what happened. Reports are private.</p><form onSubmit={(event) => { event.preventDefault(); setReported(true); }}><fieldset className="reason-list"><legend className="sr-only">Reason for report</legend>{['Inappropriate messages', 'Harassment or bullying', 'Looks under 18', 'Spam or scam', 'Something else'].map((reason, index) => <label key={reason}><input type="radio" name="reason" value={reason} required defaultChecked={index === 0} /><span>{reason}</span></label>)}</fieldset><button className="primary-button report-submit" type="submit">Continue</button></form></>}</section></div>}

    {notice && <div className="toast" role="status"><Icon name="shield" size={17} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><Icon name="close" size={15} /></button></div>}
  </div>;
}

export default App;
