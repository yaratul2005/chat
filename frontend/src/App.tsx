import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import emojiFlags from 'emoji-flags';

type Gender = 'Male' | 'Female';
type Message = { id: number; text: string; from: 'me' | 'them' | 'system'; time: string; read?: boolean };
type Person = {
  id: number; name: string; age: number; gender: Gender; country: string; countryCode: string;
  online: boolean; busy: boolean; waiting: boolean; color: string; interests: string[]; lastSeen: string; unread: number;
  messages: Message[];
};
type ServerProfile = { id: number; username: string; age: number; gender: Gender; country: string; online: boolean; busy: boolean; waiting: boolean };

async function readApiJson<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    if (contentType.includes('text/html')) {
      throw new Error('The server returned a webpage instead of its API. Check the IIS API proxy rule and rebuild the Windows backend from the latest main branch.');
    }
    throw new Error(`The server returned an unexpected response (HTTP ${response.status}). Please try again.`);
  }
  return await response.json() as T;
}

function toPerson(profile: ServerProfile): Person {
  const country = profile.country === 'ZZ' ? undefined : emojiFlags.countryCode(profile.country);
  return {
    id: profile.id, name: profile.username, age: profile.age, gender: profile.gender,
    country: profile.country === 'ZZ' ? 'Unknown' : country?.name ?? profile.country, countryCode: profile.country,
    online: profile.online, busy: profile.busy, waiting: profile.waiting, color: 'slate', interests: [], lastSeen: profile.online ? 'Online' : 'Offline', unread: 0, messages: [],
  };
}

function countryFlagEmoji(countryCode: string) {
  const normalizedCode = countryCode.toUpperCase();
  if (normalizedCode === 'ZZ' || normalizedCode === 'XX' || normalizedCode === 'UN') return undefined;
  const country = emojiFlags.countryCode(normalizedCode);
  if (country?.emoji) return country.emoji;
  if (!/^[A-Z]{2}$/.test(normalizedCode)) return undefined;
  const base = 0x1f1e6;
  return String.fromCodePoint(base + normalizedCode.charCodeAt(0) - 65, base + normalizedCode.charCodeAt(1) - 65);
}

type MatchmakerEvent =
  | { type: 'presence'; users: ServerProfile[]; online_count: number }
  | { type: 'queued'; position: number; online_users: number }
  | { type: 'matched'; session_id: string; common_interests: string[]; peer: ServerProfile }
  | { type: 'message'; from: 'stranger'; text: string; ts: number }
  | { type: 'typing'; is_typing: boolean }
  | { type: 'stranger_left' }
  | { type: 'session_ended' }
  | { type: 'error'; code: string }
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
  const countryFlag = countryFlagEmoji(person.countryCode);
  return <button className={`person-row${active ? ' selected' : ''}`} onClick={onClick} aria-pressed={active} disabled={person.busy && !showPreview}>
    <Avatar person={person} />
    <span className="person-copy"><span className="person-line"><strong>{person.name}</strong><span className="person-age">{person.age}</span></span>
      <span className="person-subline">{showPreview && latest ? latest.text : <><span className="person-country" title={person.country}>{countryFlag && <span className="country-flag" aria-hidden="true">{countryFlag}</span>}{person.country}</span><span className={`gender-mark ${person.gender === 'Male' ? 'gender-male' : 'gender-female'}`} aria-label={person.gender}>{person.gender === 'Male' ? '♂' : '♀'}</span><span className={person.online && !person.busy ? 'presence-label is-online' : 'presence-label'}>{person.busy ? 'In a chat' : person.waiting ? 'Waiting' : person.online ? 'Online' : person.lastSeen}</span></>}</span>
    </span>
    {person.unread > 0 && <span className="unread-count" aria-label={`${person.unread} unread messages`}>{person.unread}</span>}
    {showPreview && <span className="row-time">{latest?.time}</span>}
  </button>;
}

export function App() {
  const [people, setPeople] = useState<Person[]>([]);
  const [onlinePeople, setOnlinePeople] = useState<Person[]>([]);
  const [activeId, setActiveId] = useState(1);
  const [randomMode, setRandomMode] = useState(false);
  const [randomStatus, setRandomStatus] = useState<'idle' | 'connecting' | 'queued' | 'matched' | 'disconnected'>('idle');
  const randomStatusRef = useRef(randomStatus);
  randomStatusRef.current = randomStatus;
  const [queuePosition, setQueuePosition] = useState(0);
  const [randomMessages, setRandomMessages] = useState<Message[]>([]);
  const [randomPeer, setRandomPeer] = useState<Person | null>(null);
  const [strangerTyping, setStrangerTyping] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const pendingTargetRef = useRef<number | null | undefined>(undefined);
  const directoryHasLoadedRef = useRef(false);
  const typingTimerRef = useRef<number | null>(null);
  const [section, setSection] = useState<'people' | 'inbox'>('people');
  const [filter, setFilter] = useState<'All' | Gender>('All');
  const [draft, setDraft] = useState('');
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('strangerchat-theme') === 'dark' || (!localStorage.getItem('strangerchat-theme') && window.matchMedia('(prefers-color-scheme: dark)').matches));
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [sessionUser, setSessionUser] = useState<ServerProfile | null>(null);
  const [profileName, setProfileName] = useState(() => localStorage.getItem('strangerchat-profile') ?? '');
  const [profileAge, setProfileAge] = useState(() => localStorage.getItem('strangerchat-profile-age') ?? '');
  const [profileGender, setProfileGender] = useState<Gender | ''>(() => {
    const saved = localStorage.getItem('strangerchat-profile-gender');
    return saved === 'Female' || saved === 'Male' ? saved : '';
  });
  const [notice, setNotice] = useState('');
  const [filterInbox, setFilterInbox] = useState(false);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const [directoryReload, setDirectoryReload] = useState(0);
  const [onlineUserCount, setOnlineUserCount] = useState(0);
  const [inboxCount, setInboxCount] = useState(0);
  const [inboxHasNewMessage, setInboxHasNewMessage] = useState(false);
  const [reportNote, setReportNote] = useState('');
  const [reportError, setReportError] = useState('');
  const [reportSaving, setReportSaving] = useState(false);

  useEffect(() => {
    if (!sessionUser) return;
    let disposed = false;
    let reconnectTimer = 0;
    let heartbeatTimer = 0;
    let reconnectDelay = 2000;
    const connect = () => {
      if (disposed) return;
      const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${scheme}//${window.location.host}/ws`);
      socketRef.current = socket;
      socket.onopen = () => {
        if (socketRef.current !== socket) return;
        reconnectDelay = 2000;
        setDirectoryError('');
        if (pendingTargetRef.current !== undefined) {
          const targetUserId = pendingTargetRef.current;
          pendingTargetRef.current = undefined;
          socket.send(JSON.stringify({ type: 'find_match', interests: [], ...(targetUserId ? { target_user_id: targetUserId } : {}) }));
        }
        heartbeatTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }));
        }, 25000);
      };
      socket.onmessage = (frame) => handleMatchmakerMessage(frame, socket);
      socket.onerror = () => {
        if (socketRef.current === socket && randomStatusRef.current !== 'idle') {
          setRandomStatus('disconnected');
          setRandomMessages([{ id: Date.now(), text: 'The connection dropped. Reconnecting…', from: 'system', time: '' }]);
        }
      };
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        window.clearInterval(heartbeatTimer);
        if (disposed) return;
        if (randomStatusRef.current !== 'idle') setRandomStatus('disconnected');
        reconnectTimer = window.setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
      };
    };
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(heartbeatTimer);
      if (socketRef.current) {
        const socket = socketRef.current;
        socketRef.current = null;
        socket.close();
      }
    };
  }, [sessionUser]);

  useEffect(() => {
    if (!sessionUser) return;
    const timer = window.setInterval(() => {
      void fetch('/api/v1/me', { credentials: 'same-origin' }).then((response) => {
        if (response.status === 401) {
          setSessionUser(null);
          setProfileOpen(true);
        }
      }).catch(() => {});
    }, 12 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [sessionUser?.id]);

  useEffect(() => {
    if (!sessionUser || filterInbox) return;
    const timer = window.setInterval(() => setDirectoryReload((value) => value + 1), 6 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [sessionUser?.id, filterInbox]);

  useEffect(() => {
    if (!filterInbox) setOnlineUserCount(onlinePeople.length);
  }, [onlinePeople, filterInbox]);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/me', { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('No active session');
        return await readApiJson<ServerProfile>(response);
      })
      .then((profile) => {
        if (!active) return;
        setSessionUser(profile);
        setProfileName(profile.username);
        setProfileAge(String(profile.age));
        setProfileGender(profile.gender);
        localStorage.setItem('strangerchat-profile', profile.username);
        setProfileOpen(false);
      })
      .catch(() => { if (active) setProfileOpen(true); })
      .finally(() => { if (active) setProfileLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!sessionUser) { setPeople([]); return; }
    let active = true;
    const loadDirectory = async () => {
      if (!directoryHasLoadedRef.current) setPeopleLoading(true);
      try {
        const endpoint = filterInbox ? '/api/v1/inbox' : `/api/v1/users${filter === 'All' ? '' : `?gender=${encodeURIComponent(filter)}`}`;
        const response = await fetch(endpoint, { credentials: 'same-origin' });
        if (!response.ok) throw new Error('Could not load people. Try again.');
        const payload = await readApiJson<{ users?: ServerProfile[]; conversations?: ServerProfile[] }>(response);
        if (!active) return;
        const profiles = filterInbox ? payload.conversations ?? [] : payload.users ?? [];
        if (filterInbox) setPeople(profiles.map(toPerson));
        else setOnlinePeople(profiles.map(toPerson));
        setDirectoryError('');
        if (filterInbox) setInboxCount(profiles.length);
        else setOnlineUserCount(profiles.length);
      } catch (error) {
        if (active) setDirectoryError(error instanceof Error ? error.message : 'Could not load people.');
      } finally {
        if (active) { directoryHasLoadedRef.current = true; setPeopleLoading(false); }
      }
    };
    void loadDirectory();
    return () => { active = false; };
  }, [directoryReload, filter, filterInbox, sessionUser]);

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

  const directoryPeople = filterInbox ? people : onlinePeople;
  const selectedPerson = directoryPeople.find((person) => person.id === activeId) ?? directoryPeople[0] ?? {
    id: 0, name: 'StrangerChat', age: 0, gender: 'Female' as Gender, country: '—', countryCode: '—', online: false, busy: false, waiting: false,
    color: 'slate', interests: [], lastSeen: '', unread: 0, messages: [],
  };
  const activePerson: Person = randomMode
    ? { ...(randomPeer ?? { ...selectedPerson, id: -1, name: 'Stranger', age: 0 }), messages: randomMessages, online: randomStatus === 'matched' }
    : selectedPerson;
  const hasSentMessage = activePerson.messages.some((message) => message.from === 'me');
  const unreadTotal = inboxCount;
  const visiblePeople = useMemo(() => directoryPeople.filter((person) => {
    return filterInbox || filter === 'All' || person.gender === filter;
  }), [directoryPeople, filter, filterInbox]);

  function openConversation(person: Person) {
    if (person.busy && !filterInbox) { setNotice('That person is already in a chat.'); return; }
    if (!person.online && !filterInbox) { setNotice(`${person.name} is offline right now.`); return; }
    setActiveId(person.id);
    if (filterInbox && randomPeer?.id === person.id && socketRef.current?.readyState === WebSocket.OPEN) {
      setRandomMode(true);
      setRandomStatus('matched');
      setMobileChatOpen(true);
      return;
    }
    if (filterInbox) {
      setRandomMode(true);
      setMobileChatOpen(true);
      setRandomPeer(person);
      setRandomStatus('disconnected');
      setRandomMessages([{ id: Date.now(), text: 'Previous messages are kept for up to 24 hours. Start a new chat to continue.', from: 'system', time: '' }]);
      void loadChatHistory(person.id);
      return;
    }
    startRandomChat(person.id);
  }

  async function loadChatHistory(peerId: number) {
    try {
      const response = await fetch(`/api/v1/chats/${peerId}/messages`, { credentials: 'same-origin' });
      if (!response.ok) return;
      const payload = await readApiJson<{ messages?: Array<{ id: number; text: string; from: 'me' | 'them'; ts: number }> }>(response);
      const history = (payload.messages ?? []).map((message) => ({ id: message.id, text: message.text, from: message.from, time: formatTimestamp(message.ts) } satisfies Message));
      setRandomMessages((current) => {
        const intro = current.filter((message) => message.from === 'system');
        const live = current.filter((message) => message.from !== 'system');
        const liveIds = new Set(live.map((message) => message.id));
        return [...intro, ...history.filter((message) => !liveIds.has(message.id)), ...live];
      });
    } catch {
      // History is optional; keep the live chat usable if it is unavailable.
    }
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
    return;
  }

  function handleComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); }
  }

  function handleMatchmakerMessage(frame: MessageEvent, socket: WebSocket) {
    if (socketRef.current !== socket) return;
    try {
      const data = JSON.parse(frame.data) as MatchmakerEvent;
      if (data.type === 'presence') {
        const presentPeople = data.users.map(toPerson);
        const presentIds = new Set(presentPeople.map((person) => person.id));
        setOnlinePeople((current) => {
          const offlinePeople = current.filter((person) => !presentIds.has(person.id)).map((person) => person.online
            ? { ...person, online: false, busy: false, waiting: false, lastSeen: 'Offline' }
            : person);
          const next = [...presentPeople, ...offlinePeople];
          return next;
        });
        setDirectoryError('');
      } else if (data.type === 'queued') {
        setQueuePosition(data.position);
        setRandomStatus('queued');
        setRandomMessages([{ id: Date.now(), text: data.online_users <= 1 ? 'You’re first in line. Keep this window open while we wait for someone to join.' : `You’re #${data.position} in line. We’ll connect you as soon as someone is available.`, from: 'system', time: '' }]);
      } else if (data.type === 'matched') {
        const peer = toPerson(data.peer);
        setRandomMode(true);
        setMobileChatOpen(true);
        setActiveId(peer.id);
        setRandomStatus('matched');
        setQueuePosition(0);
        setStrangerTyping(false);
        setRandomPeer(peer);
        setRandomMessages([{ id: Date.now(), text: data.common_interests.length ? `You’re connected. You both like ${data.common_interests.join(', ')}.` : 'You’re connected. Say hello whenever you’re ready.', from: 'system', time: '' }]);
        void loadChatHistory(peer.id);
      } else if (data.type === 'message') {
        setStrangerTyping(false);
        setInboxHasNewMessage(true);
        void fetch('/api/v1/inbox', { credentials: 'same-origin' }).then(async (response) => {
          if (!response.ok) return;
          const payload = await readApiJson<{ conversations?: ServerProfile[] }>(response);
          setInboxCount(payload.conversations?.length ?? 0);
        }).catch(() => undefined);
        setRandomMessages((current) => [...current, { id: Date.now() + Math.random(), text: data.text, from: 'them', time: formatTimestamp(data.ts) }]);
      } else if (data.type === 'typing') {
        setStrangerTyping(data.is_typing);
      } else if (data.type === 'stranger_left') {
        setRandomStatus('disconnected');
        setRandomPeer(null);
        setStrangerTyping(false);
        setRandomMessages((current) => [...current, { id: Date.now(), text: 'The other person left the chat. Find someone new when you’re ready.', from: 'system', time: '' }]);
      } else if (data.type === 'session_ended') {
        socket.close();
        setSessionUser(null);
        setProfileOpen(true);
        setRandomStatus('disconnected');
        setRandomMessages([{ id: Date.now(), text: 'Your session expired. Create a new session to continue.', from: 'system', time: '' }]);
      } else if (data.type === 'error') {
        setRandomStatus('disconnected');
        setRandomMessages([{ id: Date.now(), text: data.code === 'user_unavailable' ? 'That person is no longer online. Choose someone else or start a random chat.' : data.code === 'rate_limited' ? 'Please wait a moment before trying again.' : 'The chat could not continue. Try again.', from: 'system', time: '' }]);
      }
    } catch {
      setNotice('The chat server sent a message the app could not read.');
    }
  }

  function startRandomChat(targetUserId?: number) {
    if (!sessionUser) { setProfileOpen(true); return; }
    setRandomMode(true);
    setMobileChatOpen(true);
    setDraft('');
    setStrangerTyping(false);
    setRandomPeer(null);
    setQueuePosition(0);
    setRandomMessages([{ id: Date.now(), text: 'Connecting to the matchmaker…', from: 'system', time: '' }]);
    setRandomStatus('connecting');
    pendingTargetRef.current = targetUserId ?? null;
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      pendingTargetRef.current = undefined;
      socket.send(JSON.stringify({ type: 'find_match', interests: [], ...(targetUserId ? { target_user_id: targetUserId } : {}) }));
      if (targetUserId) setRandomMessages([{ id: Date.now(), text: 'Connecting you with that person…', from: 'system', time: '' }]);
    } else if (socket?.readyState === WebSocket.CONNECTING) {
      setRandomMessages([{ id: Date.now(), text: 'Connecting to the chat server…', from: 'system', time: '' }]);
    } else {
      setRandomStatus('disconnected');
      setRandomMessages([{ id: Date.now(), text: 'Reconnecting to the chat server… Try again in a moment.', from: 'system', time: '' }]);
    }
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
    setProfileError('');
    setProfileSaving(true);
    const endpoint = sessionUser ? '/api/v1/me' : '/api/v1/sessions';
    fetch(endpoint, {
      method: sessionUser ? 'PUT' : 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ age: Number(profileAge), username: profileName.trim() || null, gender: profileGender, accepted_terms: true }),
    }).then(async (response) => {
      const result = await readApiJson<{ user?: ServerProfile; error?: { message?: string } }>(response);
      if (!response.ok || !result.user) throw new Error(result.error?.message ?? 'Could not save your profile.');
      setSessionUser(result.user);
      setProfileName(result.user.username);
      setProfileAge(String(result.user.age));
      setProfileGender(result.user.gender);
      localStorage.setItem('strangerchat-profile', result.user.username);
      localStorage.setItem('strangerchat-profile-age', String(result.user.age));
      localStorage.setItem('strangerchat-profile-gender', result.user.gender);
      setProfileOpen(false);
      setNotice(`Welcome, ${result.user.username}`);
    }).catch((error) => {
      setProfileError(error instanceof Error ? error.message : 'Could not save your profile.');
    }).finally(() => setProfileSaving(false));
  }

  async function submitReport(event: FormEvent) {
    event.preventDefault();
    setReportError('');
    setReportSaving(true);
    try {
      const response = await fetch('/api/v1/reports', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: new FormData(event.currentTarget as HTMLFormElement).get('reason'), note: reportNote }),
      });
      const result = await readApiJson<{ error?: { message?: string } }>(response);
      if (!response.ok) throw new Error(result.error?.message ?? 'The report could not be saved.');
      setReported(true);
    } catch (error) {
      setReportError(error instanceof Error ? error.message : 'The report could not be saved.');
    } finally {
      setReportSaving(false);
    }
  }

  async function blockActivePerson() {
    if (!randomPeer) return;
    try {
      const response = await fetch(`/api/v1/blocks/${randomPeer.id}`, { method: 'PUT', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not block this person. Try again.');
      setReportOpen(false);
      socketRef.current?.close();
      socketRef.current = null;
      setRandomStatus('disconnected');
      setRandomPeer(null);
      setRandomMode(false);
      setMobileChatOpen(false);
      setNotice(`${randomPeer.name} was blocked for this session.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not block this person.');
    }
  }

  return <div className={`app-shell${mobileChatOpen ? ' mobile-chat-open' : ''}`} aria-busy={profileLoading}>
    <aside className="rail" aria-label="Main navigation">
      <a className="brand-mark" href="#home" aria-label="StrangerChat home"><Icon name="chat" size={22} /></a>
      <nav className="rail-nav">
        <button className={`rail-button${section === 'people' ? ' rail-active' : ''}`} onClick={() => { setSection('people'); setFilterInbox(false); }} aria-label="Discover people" aria-current={section === 'people' ? 'page' : undefined}><Icon name="people" /><span>Discover</span></button>
      <button className="rail-button mobile-random" onClick={() => startRandomChat()} aria-label="Start a random chat"><Icon name="chat" /><span>Chat</span></button>
        <button className={`rail-button${section === 'inbox' ? ' rail-active' : ''}`} onClick={() => { setSection('inbox'); setFilterInbox(true); setInboxHasNewMessage(false); }} aria-label={inboxHasNewMessage ? 'Open inbox, new message' : 'Open inbox'} aria-current={section === 'inbox' ? 'page' : undefined}><Icon name="chat" /><span>Inbox</span>{unreadTotal > 0 && <i className={`rail-badge${inboxHasNewMessage ? ' rail-badge-new' : ''}`} />}</button>
      </nav>
      <div className="rail-bottom">
        <button className="rail-button theme-button" onClick={() => setDark((value) => !value)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={dark ? 'sun' : 'moon'} /><span>Theme</span></button>
        <button className="profile-avatar" onClick={() => setProfileOpen(true)} aria-label="Edit your profile">{profileName ? profileName[0].toUpperCase() : 'Y'}</button>
      </div>
      <div className="rail-mobile-actions">
        <button className="icon-button" onClick={() => setDark((value) => !value)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={dark ? 'sun' : 'moon'} /></button>
        <button className="profile-avatar" onClick={() => setProfileOpen(true)} aria-label="Edit your profile">{profileName ? profileName[0].toUpperCase() : 'Y'}</button>
      </div>
    </aside>

    <main className="workspace" id="home">
      <section className={`directory${mobileChatOpen ? ' directory-hidden' : ''}`} aria-label={section === 'people' ? 'People' : 'Inbox'}>
        <header className="directory-header">
          <div className="directory-tabs"><button className={!filterInbox ? 'tab-active' : ''} onClick={() => { setFilterInbox(false); setSection('people'); }}>Users <span>{onlineUserCount}</span></button><button className={`${filterInbox ? 'tab-active ' : ''}${inboxHasNewMessage ? 'inbox-has-new' : ''}`} onClick={() => { setFilterInbox(true); setSection('inbox'); setInboxHasNewMessage(false); }} aria-label={inboxHasNewMessage ? `Inbox, ${unreadTotal} conversations, new message` : `Inbox, ${unreadTotal} conversations`}>Inbox <span>{unreadTotal}</span></button></div>
        </header>
        <div className="filter-row" aria-label="Filter by gender">{(['All', 'Female', 'Male'] as const).map((value) => <button key={value} className={filter === value ? 'filter-active' : ''} onClick={() => setFilter(value)}>{value}</button>)}</div>
        <div className="people-list" role="list" aria-label={filterInbox ? 'Conversations' : 'Available people'}>
          {peopleLoading ? <div className="people-skeleton" role="status" aria-label={`Loading ${filterInbox ? 'conversations' : 'people'}`}><span className="sr-only">Loading {filterInbox ? 'conversations' : 'people'}…</span>{[0, 1, 2].map((item) => <div className="skeleton-person" key={item}><span className="skeleton-avatar" /><span className="skeleton-copy"><i /><i /></span></div>)}</div> : directoryError ? <div className="empty-list" role="alert"><span className="empty-icon"><Icon name="close" /></span><strong>Couldn’t load {filterInbox ? 'inbox' : 'people'}</strong><p>{directoryError}</p><button onClick={() => { setDirectoryError(''); setDirectoryReload((value) => value + 1); }}>Retry</button></div> : visiblePeople.length ? visiblePeople.map((person) => <PersonRow key={person.id} person={person} active={activeId === person.id} onClick={() => openConversation(person)} showPreview={filterInbox} />) : <div className="empty-list"><span className="empty-icon"><Icon name={filterInbox ? 'chat' : 'people'} /></span><strong>{filterInbox ? 'No active conversations' : 'No one is online yet'}</strong><p>{filterInbox ? 'Your current live chats will appear here.' : 'Keep this page open to appear in the online list.'}</p></div>}
        </div>
        <footer className="directory-footer"><span><Icon name="shield" size={15} /> Your safety comes first</span><button onClick={() => setNotice('You are chatting anonymously. Be kind and look out for each other.')}>Safety tips</button></footer>
      </section>

      <section className={`conversation${mobileChatOpen ? ' conversation-mobile-open' : ''}${hasSentMessage ? ' has-user-message' : ''}`} aria-label="Conversation">
        <header className="conversation-header">
          <button className="icon-button back-button" onClick={() => setMobileChatOpen(false)} aria-label="Back to people"><Icon name="back" /></button>
          <Avatar person={activePerson} small />
          <div className="conversation-person"><strong>{randomMode ? randomPeer ? `${randomPeer.name}, ${randomPeer.age}` : 'A stranger' : `${activePerson.name}, ${activePerson.age}`}</strong><span><i className={activePerson.online ? 'presence-mini is-online' : 'presence-mini'} />{randomMode ? randomStatus === 'matched' ? 'Connected' : randomStatus === 'queued' ? queuePosition ? `Waiting · #${queuePosition}` : 'Finding someone' : randomStatus === 'connecting' ? 'Connecting' : 'Disconnected' : activePerson.online ? 'Online now' : activePerson.lastSeen}{!randomMode && <><span className="header-dot">·</span><span className="country-code" title={activePerson.country}>{countryFlagEmoji(activePerson.countryCode) ?? (activePerson.countryCode === 'ZZ' ? activePerson.country : activePerson.countryCode)}</span></>}</span></div>
          <div className="conversation-actions">{randomMode && <button className="safety-action next-action" onClick={skipRandomChat}><span>Next</span><span aria-hidden="true">↻</span></button>}{randomMode && randomStatus === 'matched' && <button className="safety-action block-action" onClick={blockActivePerson}><span>Block</span></button>}<button className="safety-action" disabled={!randomMode || randomStatus !== 'matched'} onClick={() => { setReported(false); setReportError(''); setReportNote(''); setReportOpen(true); }}><Icon name="flag" size={17} /><span>Report</span></button>{!randomMode && <button className="icon-button more-button" onClick={() => setNotice('Start a live chat to see conversation actions.')} aria-label="More conversation actions"><Icon name="more" /></button>}</div>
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
          {!randomMode && <div className="conversation-empty"><span className="empty-icon"><Icon name="chat" /></span><strong>Choose someone who is waiting</strong><p>Or select Chat to join the random match queue.</p></div>}
        </div>
        <div className="composer-wrap">
          <div className="composer-suggestions"><span>Try saying</span>{['Hey, how is your day?', 'What are you into?'].map((suggestion) => <button key={suggestion} onClick={() => updateDraft(suggestion)}>{suggestion}</button>)}</div>
          <form className="composer" onSubmit={sendMessage}><button type="button" className="composer-tool" aria-label="Add an image" disabled onClick={() => setNotice('Image sharing is not available yet.')}><Icon name="image" /></button><textarea value={draft} onChange={(event) => updateDraft(event.target.value)} onKeyDown={handleComposerKey} rows={1} placeholder={randomMode && randomStatus !== 'matched' ? 'Waiting for a match…' : 'Write a message…'} aria-label="Write a message" maxLength={2000} disabled={!randomMode || randomStatus !== 'matched'} /><button type="button" className="composer-tool emoji-tool" aria-label="Add an emoji" onClick={() => updateDraft(`${draft}${draft ? ' ' : ''}😊`)} disabled={!randomMode || randomStatus !== 'matched'}><Icon name="smile" /></button><button type="submit" className="send-button" disabled={!draft.trim() || !randomMode || randomStatus !== 'matched'} aria-label="Send message"><Icon name="send" size={18} /></button></form>
          <p className="composer-hint">Press <kbd>Enter</kbd> to send <span>·</span> <kbd>Shift + Enter</kbd> for a new line</p>
        </div>
      </section>
    </main>

    <footer className="app-footer">
      <a className="footer-brand" href="#home"><span>SC</span><strong>strangerchat.help</strong></a>
      <p>18+ only <span>·</span> Keep personal details private and treat each other with respect.</p>
      <div className="footer-links"><a href="/safety">Safety</a><a href="/about">About</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/contact">Contact</a></div>
    </footer>

    {profileOpen && <div className="modal-backdrop" role="presentation"><section className="modal-card profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title"><button className="modal-close icon-button" aria-label="Close profile setup" onClick={() => { if (sessionUser) setProfileOpen(false); }}><Icon name="close" /></button><span className="modal-mark"><Icon name="chat" size={24} /></span><span className="eyebrow">Welcome to strangerchat</span><h2 id="profile-title">Good conversations<br />start with hello.</h2><p>Choose a name and we'll find a friendly face to start with. You can stay anonymous.</p><form onSubmit={startProfile}><label className="field-label" htmlFor="profile-name">Username (optional)</label><input className="text-field" id="profile-name" autoComplete="nickname" maxLength={20} value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="3–20 letters, numbers, or underscores" /><div className="profile-fields"><div><label className="field-label" htmlFor="profile-age">Your age</label><input className="text-field" id="profile-age" type="number" inputMode="numeric" min="18" max="99" value={profileAge} onChange={(event) => setProfileAge(event.target.value)} placeholder="18+" required /></div><fieldset className="gender-field"><legend className="field-label">Gender</legend><div className="gender-options">{(['Female', 'Male'] as const).map((gender) => <label key={gender} className={profileGender === gender ? 'gender-selected' : ''}><input type="radio" name="profile-gender" value={gender} checked={profileGender === gender} onChange={() => setProfileGender(gender)} required /><span>{gender}</span></label>)}</div></fieldset></div><label className="age-consent"><input type="checkbox" required /><span>I confirm that I am 18 or older and agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label>{profileError && <p className="field-error" role="alert">{profileError}</p>}<button className="primary-button" type="submit" disabled={profileSaving}>{profileSaving ? 'Saving profile…' : sessionUser ? 'Save profile' : 'Start chatting'} <span>→</span></button></form><div className="modal-safety"><Icon name="shield" size={16} /> Session stays available for 29 days after your last activity; chat history is kept for up to 24 hours.</div></section></div>}

    {reportOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportOpen(false); }}><section className="modal-card report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title"><button className="modal-close icon-button" aria-label="Close report dialog" onClick={() => setReportOpen(false)}><Icon name="close" /></button>{reported ? <><span className="report-success"><Icon name="check" /></span><span className="eyebrow">Thanks for helping keep chat safe</span><h2 id="report-title">Report received</h2><p>Your report has been saved for moderation review. Reports that someone may be under 18 immediately restrict that account pending review.</p><div className="report-actions"><button className="secondary-button" onClick={blockActivePerson}>Block {activePerson.name}</button><button className="primary-button" onClick={() => setReportOpen(false)}>Done</button></div></> : <><span className="modal-mark report-mark"><Icon name="flag" /></span><span className="eyebrow">Help keep this community safe</span><h2 id="report-title">Report {activePerson.name}</h2><p>Choose the reason that best describes what happened. Reports are private.</p><form onSubmit={submitReport}><fieldset className="reason-list"><legend className="sr-only">Reason for report</legend>{['Inappropriate messages', 'Harassment or bullying', 'Looks under 18', 'Spam or scam', 'Something else'].map((reason, index) => <label key={reason}><input type="radio" name="reason" value={reason} required defaultChecked={index === 0} /><span>{reason}</span></label>)}</fieldset><label className="field-label" htmlFor="report-note">Additional details (optional)</label><textarea className="text-field report-note" id="report-note" value={reportNote} onChange={(event) => setReportNote(event.target.value)} maxLength={1000} rows={3} placeholder="Share relevant context" />{reportError && <p className="field-error" role="alert">{reportError}</p>}<button className="primary-button report-submit" type="submit" disabled={reportSaving}>{reportSaving ? 'Sending…' : 'Send report'}</button></form></>}</section></div>}

    {notice && <div className="toast" role="status"><Icon name="shield" size={17} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><Icon name="close" size={15} /></button></div>}
  </div>;
}

export default App;
