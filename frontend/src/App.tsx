import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import emojiFlags from 'emoji-flags';
import { House, LifeBuoy, Menu, MessageCircle, UserRound } from 'lucide-react';
import TurnstileWidget from './components/TurnstileWidget';
import { trackGuestSessionCreated } from './analytics';
import { profileAvatarUrl, resolveProfileAvatarId } from './profileAvatars';

const EmojiPicker = lazy(() => import('emoji-picker-react'));

type Gender = 'Male' | 'Female';
type Message = { id: number; text: string; from: 'me' | 'them'; time: string; timestampMs?: number; read?: boolean; clientId?: string; sending?: boolean; failed?: boolean; uncertain?: boolean; delivered?: boolean; retryOnReconnect?: boolean };
type Person = {
  id: number; name: string; username: string; age: number; gender: Gender; country: string; countryCode: string; bio: string; relationship: string;
  avatarVersion: number; avatarId: number; googleVerified: boolean;
  online: boolean; busy: boolean; waiting: boolean; color: string; interests: string[]; unread: number;
  messages: Message[];
};
type ServerProfile = { id: number; username: string; display_name?: string; bio?: string; relationship?: string; avatar_version?: number; avatar_id?: number | null; google_verified?: boolean; age: number; gender: Gender; country: string; online: boolean; busy: boolean; waiting: boolean; unread?: boolean };
const COMPOSER_SUGGESTIONS_DISMISSED_KEY = 'strangerchat-composer-suggestions-dismissed';

function lastConversationKey(userId: number) {
  return `strangerchat-last-conversation:${userId}`;
}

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
    id: profile.id, name: profile.display_name?.trim() || profile.username, username: profile.username, age: profile.age, gender: profile.gender, bio: profile.bio ?? '', relationship: profile.relationship ?? '', avatarVersion: profile.avatar_version ?? 0, avatarId: resolveProfileAvatarId(profile.id, profile.avatar_id), googleVerified: profile.google_verified === true,
    country: profile.country === 'ZZ' ? 'Unknown' : country?.name ?? profile.country, countryCode: profile.country,
    online: profile.online, busy: profile.busy, waiting: profile.waiting, color: 'slate', interests: [], unread: profile.unread ? 1 : 0, messages: [],
  };
}

function countryFlagUrl(countryCode: string) {
  const normalizedCode = countryCode.toLowerCase();
  if (!/^[a-z]{2}$/.test(normalizedCode) || ['zz', 'xx', 'un'].includes(normalizedCode)) return undefined;
  return `/country-flags/${normalizedCode}.svg`;
}

type ChatEvent =
  | { type: 'presence'; users: ServerProfile[]; online_count: number }
  | { type: 'chat_started'; session_id: string; peer: ServerProfile; request_id?: string }
  | { type: 'message'; from: 'peer'; sender_id: number; sender?: ServerProfile; message_id: number; text: string; ts: number }
  | { type: 'message_sent'; client_id: string; message_id: number; ts: number }
  | { type: 'message_delivered'; message_id: number; recipient_id: number }
  | { type: 'message_rejected'; client_id: string; code: string }
  | { type: 'typing'; from_user_id: number; is_typing: boolean }
  | { type: 'inbox_updated' }
  | { type: 'peer_left' }
  | { type: 'session_ended' }
  | { type: 'error'; code: string }
  | { type: 'pong' };

function formatTimestamp(timestamp?: number) {
  const date = timestamp ? new Date(timestamp * 1000) : new Date();
  const today = new Date();
  const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  if (date.toDateString() !== today.toDateString()) {
    options.month = 'short';
    options.day = 'numeric';
  }
  if (date.getFullYear() !== today.getFullYear()) options.year = 'numeric';
  return new Intl.DateTimeFormat([], options).format(date);
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5 8 8 0 0 1-3.7-.9L4 20l1.4-4.1A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01"/></>,
    people: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/></>,
    settings: <><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.4.8l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.4-.8l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.7l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.4-.8l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.4.8l1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.7Z" transform="translate(-1 -1) scale(1.08)"/></>,
    support: <><circle cx="12" cy="12" r="9"/><path d="M4.9 4.9 9 9m11-4.1L15 9m-6 6-4.1 4.1M15 15l4.1 4.1"/><circle cx="12" cy="12" r="3"/></>,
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
    check: <path d="m5 12 4 4L19 6"/>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function Avatar({ person, small = false }: { person: Pick<Person, 'id' | 'name' | 'color' | 'online' | 'avatarVersion' | 'avatarId'>; small?: boolean }) {
  const [failedUrl, setFailedUrl] = useState('');
  const uploadedUrl = person.avatarVersion > 0 ? `/api/v1/users/${person.id}/avatar?v=${person.avatarVersion}` : '';
  const presetUrl = profileAvatarUrl(person.avatarId) ?? '';
  const imageUrl = uploadedUrl && failedUrl !== uploadedUrl ? uploadedUrl : presetUrl && failedUrl !== presetUrl ? presetUrl : '';
  return <span className={`avatar avatar-${person.color}${small ? ' avatar-small' : ''}`} aria-hidden="true">{imageUrl ? <img src={imageUrl} alt="" onError={() => setFailedUrl(imageUrl)} /> : person.name.slice(0, 1)}{!small && <i className={person.online ? 'presence online' : 'presence'} />}</span>;
}

function EmojiPickerControl({ dark, disabled, onSelect }: { dark: boolean; disabled: boolean; onSelect: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const controlRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pickerId = useId();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !controlRef.current?.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return <div className="emoji-picker-control" ref={controlRef}>
    <button ref={triggerRef} type="button" className="composer-tool emoji-tool" onClick={() => setOpen((current) => !current)} aria-label="Choose emoji" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? pickerId : undefined} disabled={disabled}><Icon name="smile" /></button>
    {open && <div className="emoji-picker-popover" id={pickerId} role="dialog" aria-label="Choose an emoji">
      <Suspense fallback={<div className="emoji-picker-loading" role="status">Loading emoji…</div>}>
        <EmojiPicker colorScheme={dark ? 'dark' : 'light'} emojiStyle="native" lazyLoadEmojis autoFocusSearch={false} previewConfig={{ showPreview: false }} width="100%" height={380} onEmojiClick={({ emoji }) => { onSelect(emoji); setOpen(false); triggerRef.current?.focus(); }} />
      </Suspense>
    </div>}
  </div>;
}

function PersonRow({ person, active, onClick, showPreview = false }: { person: Person; active: boolean; onClick: () => void; showPreview?: boolean }) {
  const [countryOpen, setCountryOpen] = useState(false);
  const latest = person.messages.at(-1);
  const countryFlag = countryFlagUrl(person.countryCode);
  const profileUrl = `/profile?user=${person.id}`;
  const activateRow = () => {
    setCountryOpen(false);
    onClick();
  };
  const openChatOnKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activateRow();
    }
  };
  return <div className={`person-row${active ? ' selected' : ''}`} role="listitem" tabIndex={0} aria-current={active ? 'true' : undefined} onClick={activateRow} onKeyDown={openChatOnKeyboard}>
    {person.googleVerified ? <a className="person-profile-avatar" href={profileUrl} aria-label={`View ${person.name}'s profile`} onClick={(event) => event.stopPropagation()}><Avatar person={person} /></a> : <Avatar person={person} />}
    <span className="person-copy"><span className="person-line"><strong>{person.googleVerified ? <a className="person-profile-name" href={profileUrl} onClick={(event) => event.stopPropagation()}>{person.name}</a> : person.name}</strong><span className="person-age">{person.age}</span></span>
      <span className="person-subline">{showPreview && latest ? latest.text : <span className={`gender-mark ${person.gender === 'Male' ? 'gender-male' : 'gender-female'}`} aria-label={person.gender}>{person.gender === 'Male' ? '♂' : '♀'}</span>}</span>
      <span className="sr-only">{person.waiting ? 'Waiting' : person.online ? 'Online' : 'Offline'}</span>
    </span>
    {person.unread > 0 && <span className="unread-count" aria-label="Unread conversation">•</span>}
    {countryFlag && <button
      className={`person-country-toggle${countryOpen ? ' is-open' : ''}`}
      type="button"
      aria-label={`Country: ${person.country}`}
      aria-expanded={countryOpen}
      onClick={(event) => {
        event.stopPropagation();
        setCountryOpen((open) => !open);
      }}
    >
      <img src={countryFlag} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      <span className="person-country-tooltip" role="tooltip">{person.country}</span>
    </button>}
    {!showPreview && (person.bio || person.relationship || person.username !== person.name) && <span className="person-profile-meta">{[person.username !== person.name ? `@${person.username}` : '', person.relationship, person.bio].filter(Boolean).join(' · ')}</span>}
    {showPreview && <span className="row-time">{latest?.time}</span>}
  </div>;
}

export function App() {
  const [people, setPeople] = useState<Person[]>([]);
  const [onlinePeople, setOnlinePeople] = useState<Person[]>([]);
  const [activeId, setActiveId] = useState(1);
  const [directChatOpen, setDirectChatOpen] = useState(false);
  const [chatStatus, setChatStatus] = useState<'idle' | 'connecting' | 'connected' | 'disconnected'>('idle');
  const chatStatusRef = useRef(chatStatus);
  chatStatusRef.current = chatStatus;
  const [chatMessages, setChatMessages] = useState<Message[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [chatPeer, setChatPeer] = useState<Person | null>(null);
  const [hasSentMessage, setHasSentMessage] = useState(() => localStorage.getItem(COMPOSER_SUGGESTIONS_DISMISSED_KEY) === 'true');
  const [strangerTyping, setStrangerTyping] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const chatBodyRef = useRef<HTMLDivElement>(null);
  const preserveScrollHeightRef = useRef<number | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const pendingTargetRef = useRef<number | undefined>(undefined);
  const activeChatTargetRef = useRef<number | undefined>(undefined);
  const restoredConversationSessionRef = useRef<number | null>(null);
  const requestedTargetRef = useRef<number | undefined>(undefined);
  const chatRequestIdRef = useRef('');
  const chatRequestTimeoutRef = useRef<number | null>(null);
  const outgoingTextRef = useRef(new Map<string, { text: string; targetUserId: number }>());
  const retryMessagesRef = useRef(new Map<string, { text: string; targetUserId: number }>());
  const directoryHasLoadedRef = useRef(false);
  const typingTimerRef = useRef<number | null>(null);
  const [section, setSection] = useState<'people' | 'inbox'>('people');
  const [filter, setFilter] = useState<'All' | Gender>('All');
  const [draft, setDraft] = useState('');
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [mobileDockMode, setMobileDockMode] = useState<'compose' | 'navigation'>('navigation');
  const [dark, setDark] = useState(() => localStorage.getItem('strangerchat-theme') === 'dark' || (!localStorage.getItem('strangerchat-theme') && window.matchMedia('(prefers-color-scheme: dark)').matches));
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signupMethod, setSignupMethod] = useState<'choose' | 'guest' | 'google-verified'>('choose');
  const [googleSignupBusy, setGoogleSignupBusy] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [showLoadingScreen, setShowLoadingScreen] = useState(true);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [turnstileConfig, setTurnstileConfig] = useState<{ enabled: boolean; site_key?: string } | null>(null);
  const [signupTurnstileToken, setSignupTurnstileToken] = useState('');
  const [signupWidgetKey, setSignupWidgetKey] = useState(0);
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
  const [messageAlert, setMessageAlert] = useState('');
  const [reportNote, setReportNote] = useState('');
  const [reportError, setReportError] = useState('');
  const [reportSaving, setReportSaving] = useState(false);

  function clearChatRequestTimeout() {
    if (chatRequestTimeoutRef.current !== null) {
      window.clearTimeout(chatRequestTimeoutRef.current);
      chatRequestTimeoutRef.current = null;
    }
  }

  function requestDirectChat(socket: WebSocket, targetUserId: number) {
    clearChatRequestTimeout();
    const requestId = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    chatRequestIdRef.current = requestId;
    setChatStatus('connecting');
    socket.send(JSON.stringify({ type: 'start_chat', target_user_id: targetUserId, request_id: requestId }));
    chatRequestTimeoutRef.current = window.setTimeout(() => {
      if (chatRequestIdRef.current !== requestId || activeChatTargetRef.current !== targetUserId || socketRef.current !== socket) return;
      chatRequestTimeoutRef.current = null;
      setChatStatus('disconnected');
      setNotice('The chat server did not confirm the conversation. Reconnecting…');
      if (socket.readyState === WebSocket.OPEN) socket.close();
    }, 10000);
  }

  useEffect(() => {
    if (profileLoading) return;
    const timer = window.setTimeout(() => setShowLoadingScreen(false), 220);
    return () => window.clearTimeout(timer);
  }, [profileLoading]);

  useEffect(() => {
    let disposed = false;
    fetch('/api/v1/security/turnstile', { credentials: 'same-origin', cache: 'no-store' })
      .then(readApiJson<{ enabled: boolean; site_key?: string }>)
      .then(config => { if (!disposed) setTurnstileConfig(config); })
      .catch(() => { if (!disposed) setTurnstileConfig({ enabled: false }); });
    return () => { disposed = true; };
  }, []);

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
        void refreshInbox();
        const targetUserId = pendingTargetRef.current ?? activeChatTargetRef.current;
        if (targetUserId !== undefined) {
          pendingTargetRef.current = undefined;
          requestedTargetRef.current = targetUserId;
          setChatStatus('connecting');
          requestDirectChat(socket, targetUserId);
        }
        heartbeatTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }));
        }, 25000);
      };
      socket.onmessage = (frame) => handleChatMessage(frame, socket);
      socket.onerror = () => {
        if (socketRef.current === socket && chatStatusRef.current !== 'idle') {
          setChatStatus('disconnected');
        }
      };
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        window.clearInterval(heartbeatTimer);
        clearChatRequestTimeout();
        if (disposed) return;
        requestedTargetRef.current = undefined;
        if (chatStatusRef.current !== 'idle') {
          setChatStatus('disconnected');
          setChatMessages((current) => current.map((message) => message.from === 'me' && message.sending
            ? { ...message, sending: false, uncertain: true }
            : message));
        }
        reconnectTimer = window.setTimeout(connect, reconnectDelay * (0.85 + Math.random() * 0.3));
        reconnectDelay = Math.min(reconnectDelay * 2, 15000);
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
      clearChatRequestTimeout();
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
    if (sessionUser) void refreshInbox();
  }, [sessionUser?.id]);

  useEffect(() => {
    if (!filterInbox) setOnlineUserCount(onlinePeople.length);
  }, [onlinePeople, filterInbox]);

  useEffect(() => {
    const chatBody = chatBodyRef.current;
    if (!chatBody) return;
    if (preserveScrollHeightRef.current !== null) {
      chatBody.scrollTop += chatBody.scrollHeight - preserveScrollHeightRef.current;
      preserveScrollHeightRef.current = null;
    } else if (shouldAutoScrollRef.current) {
      chatBody.scrollTop = chatBody.scrollHeight;
    }
  }, [chatMessages, strangerTyping]);

  useEffect(() => {
    let active = true;
    const googleSignupResult = new URLSearchParams(window.location.search).get('google_signup');
    if (googleSignupResult) {
      window.history.replaceState({}, '', window.location.pathname);
      if (googleSignupResult === 'ready') setSignupMethod('google-verified');
      else {
        const messages: Record<string, string> = {
          cancelled: 'Google sign-in was cancelled. You can continue as a guest or try again.',
          identity_in_use: 'That Google account is already connected to another profile.',
          email_unverified: 'Choose a Google account with a verified email address.',
        };
        setNotice(messages[googleSignupResult] ?? 'Google sign-in could not be completed. Please try again.');
      }
    }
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
        if (filterInbox) {
          const unreadCount = profiles.filter((profile) => profile.unread).length;
          setInboxCount(unreadCount);
          setInboxHasNewMessage(unreadCount > 0);
          if (unreadCount === 0) setMessageAlert('');
        }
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

  useEffect(() => {
    if (!messageAlert) return;
    const timer = window.setTimeout(() => setMessageAlert(''), 6500);
    return () => window.clearTimeout(timer);
  }, [messageAlert]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('profile_updated') !== '1') return;
    url.searchParams.delete('profile_updated');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setNotice('Profile updated.');
  }, []);

  const directoryPeople = filterInbox ? people : onlinePeople;
  const selectedPerson = directoryPeople.find((person) => person.id === activeId) ?? directoryPeople[0] ?? {
    id: 0, name: 'StrangerChat', username: '', age: 0, gender: 'Female' as Gender, country: '—', countryCode: '—', bio: '', relationship: '', online: false, busy: false, waiting: false,
    avatarVersion: 0, avatarId: 0, googleVerified: false, color: 'slate', interests: [], unread: 0, messages: [],
  };
  const activePerson: Person = directChatOpen
    ? { ...(chatPeer ?? selectedPerson), messages: chatMessages, online: (chatPeer ?? selectedPerson).online }
    : selectedPerson;
  const activeCountryFlag = countryFlagUrl(activePerson.countryCode);
  const sessionAvatarSource = sessionUser
    ? sessionUser.avatar_version
      ? `/api/v1/users/${sessionUser.id}/avatar?v=${sessionUser.avatar_version}`
      : profileAvatarUrl(resolveProfileAvatarId(sessionUser.id, sessionUser.avatar_id))
    : undefined;
  const conversationStatusLabel = !directChatOpen
    ? 'Select a user from the directory'
    : chatStatus === 'connected'
      ? activePerson.online ? 'Online' : 'Offline · messages will be saved'
      : chatStatus === 'connecting' ? 'Connecting…' : chatStatus === 'disconnected' ? 'Reconnecting…' : 'Choose a person';
  const unreadTotal = inboxCount;
  const mobileComposerMode = mobileChatOpen && directChatOpen && mobileDockMode === 'compose';
  const visiblePeople = useMemo(() => directoryPeople.filter((person) => {
    return filterInbox || filter === 'All' || person.gender === filter;
  }), [directoryPeople, filter, filterInbox]);

  function openConversation(person: Person) {
    setActiveId(person.id);
    if (filterInbox && chatPeer?.id === person.id && chatStatus === 'connected' && socketRef.current?.readyState === WebSocket.OPEN) {
      setDirectChatOpen(true);
      setChatStatus('connected');
      setMobileChatOpen(true);
      setMobileDockMode('compose');
      return;
    }
    startDirectChat(person.id);
  }

  async function loadChatHistory(peerId: number, before?: { timestampMs: number; id: number }) {
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (before) {
        params.set('before_ts_ms', String(before.timestampMs));
        params.set('before_id', String(before.id));
      }
      const response = await fetch(`/api/v1/chats/${peerId}/messages?${params}`, { credentials: 'same-origin' });
      if (!response.ok) return;
      const payload = await readApiJson<{ messages?: Array<{ id: number; text: string; from: 'me' | 'them'; ts: number; ts_ms: number }>; has_more?: boolean }>(response);
      if (activeChatTargetRef.current !== peerId) return;
      if (!before) void markChatRead(peerId);
      const history = (payload.messages ?? []).map((message) => ({ id: message.id, text: message.text, from: message.from, time: formatTimestamp(message.ts), timestampMs: message.ts_ms } satisfies Message));
      setHistoryHasMore(payload.has_more === true);
      if (before) {
        if (chatBodyRef.current) preserveScrollHeightRef.current = chatBodyRef.current.scrollHeight;
        shouldAutoScrollRef.current = false;
        setChatMessages((current) => {
          const currentIds = new Set(current.map((message) => message.id));
          return [...history.filter((message) => !currentIds.has(message.id)), ...current];
        });
      } else {
        setChatMessages((current) => {
          const liveIds = new Set(current.map((message) => message.id));
          const confirmedIds = new Set(history.map((message) => message.id));
          const transientMessages = current.filter((message) => !message.uncertain && !confirmedIds.has(message.id));
          return [...history, ...transientMessages.filter((message) => !liveIds.has(message.id))];
        });
      }
      const socket = socketRef.current;
      if (!before && activeChatTargetRef.current === peerId && socket?.readyState === WebSocket.OPEN) {
        window.requestAnimationFrame(() => {
          if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN || activeChatTargetRef.current !== peerId) return;
          for (const message of payload.messages ?? []) {
            if (message.from === 'them') socket.send(JSON.stringify({ type: 'message_received', message_id: message.id, sender_id: peerId }));
          }
        });
      }
    } catch {
      // History is optional; keep the live chat usable if it is unavailable.
    }
  }

  function loadOlderHistory() {
    const peerId = activeChatTargetRef.current;
    const firstMessage = chatMessages.find((message) => message.timestampMs !== undefined);
    const timestampMs = firstMessage?.timestampMs;
    if (peerId === undefined || !firstMessage || timestampMs === undefined || historyLoading) return;
    setHistoryLoading(true);
    void loadChatHistory(peerId, { timestampMs, id: firstMessage.id })
      .finally(() => setHistoryLoading(false));
  }

  async function refreshInbox() {
    try {
      const response = await fetch('/api/v1/inbox', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      const payload = await readApiJson<{ conversations?: ServerProfile[] }>(response);
      const conversations = (payload.conversations ?? []).map(toPerson);
      const unreadCount = conversations.filter((person) => person.unread > 0).length;
      setInboxCount(unreadCount);
      setInboxHasNewMessage(unreadCount > 0);
      if (unreadCount === 0) setMessageAlert('');
      setPeople((current) => {
        const existing = new Map(current.map((person) => [person.id, person]));
        return conversations.map((person) => ({ ...existing.get(person.id), ...person }));
      });
      if (restoredConversationSessionRef.current !== sessionUser?.id && sessionUser) {
        restoredConversationSessionRef.current = sessionUser.id;
        const savedPeerId = Number(localStorage.getItem(lastConversationKey(sessionUser.id)));
        const restoredPeer = conversations.find((person) => person.id === savedPeerId) ?? conversations[0];
        if (restoredPeer) {
          setSection('inbox');
          setFilterInbox(true);
          setActiveId(restoredPeer.id);
          startDirectChat(restoredPeer.id);
        }
      }
    } catch {
      // Keep the live chat available if inbox refresh is temporarily unavailable.
    }
  }

  async function markChatRead(peerId: number) {
    if (document.visibilityState !== 'visible') return;
    try {
      const response = await fetch(`/api/v1/chats/${peerId}/read`, { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      await refreshInbox();
    } catch {
      // A later inbox refresh will reconcile the read state.
    }
  }

  function sendMessage(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    if (directChatOpen) {
      const socket = socketRef.current;
      if (chatStatus !== 'connected' || socket?.readyState !== WebSocket.OPEN) return;
      const targetUserId = activeChatTargetRef.current;
      if (targetUserId === undefined) return;
      const clientId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      outgoingTextRef.current.set(clientId, { text, targetUserId });
      socket.send(JSON.stringify({ type: 'typing', target_user_id: targetUserId, is_typing: false }));
      socket.send(JSON.stringify({ type: 'message', target_user_id: targetUserId, text, client_id: clientId }));
      setChatMessages((current) => [...current, { id: Date.now() + Math.random(), clientId, sending: true, text, from: 'me', time: formatTimestamp() }]);
      localStorage.setItem(COMPOSER_SUGGESTIONS_DISMISSED_KEY, 'true');
      setHasSentMessage(true);
      setDraft('');
      setStrangerTyping(false);
      return;
    }
    return;
  }

  function handleComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); }
  }

  function handleChatMessage(frame: MessageEvent, socket: WebSocket) {
    if (socketRef.current !== socket) return;
    try {
      const data = JSON.parse(frame.data) as ChatEvent;
      if (data.type === 'presence') {
        const presentPeople = data.users.map(toPerson);
        const presentIds = new Set(presentPeople.map((person) => person.id));
        setOnlinePeople((current) => {
          const offlinePeople = current.filter((person) => !presentIds.has(person.id)).map((person) => person.online
            ? { ...person, online: false, busy: false, waiting: false }
            : person);
          const next = [...presentPeople, ...offlinePeople];
          return next;
        });
        const presentById = new Map(presentPeople.map((person) => [person.id, person]));
        setPeople((current) => current.map((person) => {
          const live = presentById.get(person.id);
          return live
            ? { ...person, online: true, busy: live.busy, waiting: live.waiting }
            : person.online ? { ...person, online: false, busy: false, waiting: false } : person;
        }));
        const activePeerId = activeChatTargetRef.current;
        if (activePeerId !== undefined) {
          const liveActivePeer = presentById.get(activePeerId);
          setChatPeer((current) => current?.id === activePeerId
            ? { ...current, online: Boolean(liveActivePeer), busy: false }
            : current);
        }
        setDirectoryError('');
        const desiredPeerId = activeChatTargetRef.current;
        const liveSocket = socketRef.current;
        if (desiredPeerId !== undefined
          && data.users.some((person) => person.id === desiredPeerId && person.online)
          && liveSocket?.readyState === WebSocket.OPEN
          && requestedTargetRef.current !== desiredPeerId) {
          requestedTargetRef.current = desiredPeerId;
          setChatStatus('connecting');
          requestDirectChat(liveSocket, desiredPeerId);
        }
      } else if (data.type === 'chat_started') {
        const peer = toPerson(data.peer);
        if (activeChatTargetRef.current !== peer.id || (data.request_id && data.request_id !== chatRequestIdRef.current)) return;
        clearChatRequestTimeout();
        const isSamePeer = activeChatTargetRef.current === peer.id;
        shouldAutoScrollRef.current = true;
        activeChatTargetRef.current = peer.id;
        requestedTargetRef.current = peer.id;
        pendingTargetRef.current = undefined;
        setDirectChatOpen(true);
        setMobileChatOpen(true);
        setMobileDockMode('compose');
        setActiveId(peer.id);
        setChatStatus('connected');
        setStrangerTyping(false);
        setChatPeer(peer);
        if (!isSamePeer) {
          setChatMessages([]);
          setHistoryHasMore(false);
        }
        for (const [clientId, pending] of retryMessagesRef.current) {
          if (pending.targetUserId !== peer.id || socket.readyState !== WebSocket.OPEN) continue;
          retryMessagesRef.current.delete(clientId);
          outgoingTextRef.current.set(clientId, pending);
          socket.send(JSON.stringify({ type: 'message', target_user_id: pending.targetUserId, text: pending.text, client_id: clientId }));
          setChatMessages((current) => current.map((message) => message.clientId === clientId
            ? { ...message, sending: true, failed: false, uncertain: false, retryOnReconnect: false }
            : message));
        }
        void loadChatHistory(peer.id);
      } else if (data.type === 'message') {
        setStrangerTyping(false);
        const isVisibleConversation = activeChatTargetRef.current === data.sender_id && document.visibilityState === 'visible';
        if (activeChatTargetRef.current === data.sender_id) {
          setChatMessages((current) => current.some((message) => message.id === data.message_id)
            ? current
            : [...current, { id: data.message_id, text: data.text, from: 'them', time: formatTimestamp(data.ts), timestampMs: data.ts * 1000 }]);
          window.requestAnimationFrame(() => {
            if (socketRef.current === socket && socket.readyState === WebSocket.OPEN && activeChatTargetRef.current === data.sender_id) {
              socket.send(JSON.stringify({ type: 'message_received', message_id: data.message_id, sender_id: data.sender_id }));
            }
          });
        }
        if (isVisibleConversation) {
          void markChatRead(data.sender_id);
        } else {
          setInboxHasNewMessage(true);
          void refreshInbox();
          setMessageAlert(data.sender?.display_name?.trim() || data.sender?.username || 'Someone');
        }
      } else if (data.type === 'inbox_updated') {
        void refreshInbox();
      } else if (data.type === 'message_sent') {
        outgoingTextRef.current.delete(data.client_id);
        retryMessagesRef.current.delete(data.client_id);
        void refreshInbox();
        setChatMessages((current) => current.map((message) => message.clientId === data.client_id
          ? { ...message, id: data.message_id, time: formatTimestamp(data.ts), sending: false }
          : message));
      } else if (data.type === 'message_delivered') {
        if (activeChatTargetRef.current === data.recipient_id) {
          setChatMessages((current) => current.map((message) => message.id === data.message_id
            ? { ...message, delivered: true }
            : message));
        }
      } else if (data.type === 'message_rejected') {
        const outgoing = outgoingTextRef.current.get(data.client_id);
        if (data.code === 'chat_not_connected' && outgoing && activeChatTargetRef.current === outgoing.targetUserId) {
          retryMessagesRef.current.set(data.client_id, outgoing);
          setChatMessages((current) => current.map((message) => message.clientId === data.client_id
            ? { ...message, sending: false, failed: true, retryOnReconnect: true }
            : message));
          setChatStatus('connecting');
          setNotice('Restoring your live chat…');
          if (activeChatTargetRef.current === outgoing.targetUserId && socket.readyState === WebSocket.OPEN) {
            requestedTargetRef.current = outgoing.targetUserId;
            requestDirectChat(socket, outgoing.targetUserId);
          }
        } else {
          outgoingTextRef.current.delete(data.client_id);
          retryMessagesRef.current.delete(data.client_id);
          setChatMessages((current) => current.map((message) => message.clientId === data.client_id
            ? { ...message, sending: false, failed: true }
            : message));
          setNotice(data.code === 'storage_unavailable'
            ? 'Your message could not be saved, so it was not delivered. Please try again.'
            : data.code === 'rate_limited'
              ? 'You’re sending messages too quickly. Please wait a moment and try again.'
              : 'Your message could not be sent. Please try again.');
        }
      } else if (data.type === 'typing') {
        if (activeChatTargetRef.current === data.from_user_id) setStrangerTyping(data.is_typing);
      } else if (data.type === 'peer_left') {
        clearChatRequestTimeout();
        activeChatTargetRef.current = undefined;
        pendingTargetRef.current = undefined;
        requestedTargetRef.current = undefined;
        if (sessionUser) localStorage.removeItem(lastConversationKey(sessionUser.id));
        setChatStatus('idle');
        setChatPeer(null);
        setStrangerTyping(false);
      } else if (data.type === 'session_ended') {
        clearChatRequestTimeout();
        socket.close();
        setSessionUser(null);
        setProfileOpen(true);
        setChatStatus('idle');
        setChatMessages([]);
      } else if (data.type === 'error') {
        if (data.code === 'user_unavailable') {
          clearChatRequestTimeout();
          activeChatTargetRef.current = undefined;
          pendingTargetRef.current = undefined;
          requestedTargetRef.current = undefined;
          if (sessionUser) localStorage.removeItem(lastConversationKey(sessionUser.id));
          setChatStatus('idle');
          setNotice('That person is no longer available. Choose someone else from the users list.');
        } else if (data.code === 'storage_unavailable' || data.code === 'rate_limited') {
          setChatMessages((current) => current.map((message) => message.from === 'me' && message.sending
            ? { ...message, sending: false, failed: true }
            : message));
          setNotice(data.code === 'storage_unavailable'
            ? 'Your message could not be saved, so it was not delivered. Please try again.'
            : 'You’re sending messages too quickly. Please wait a moment and try again.');
        } else if (data.code === 'chat_not_connected') {
          setChatStatus('connecting');
          setNotice('Restoring your live chat…');
          const targetUserId = activeChatTargetRef.current;
          if (targetUserId !== undefined && socket.readyState === WebSocket.OPEN) {
            requestedTargetRef.current = targetUserId;
            requestDirectChat(socket, targetUserId);
          } else {
            requestedTargetRef.current = undefined;
          }
        } else if (data.code === 'invalid_message') {
          setChatMessages((current) => current.map((message) => message.from === 'me' && message.sending
            ? { ...message, sending: false, failed: true }
            : message));
          setNotice('That message could not be sent. Check its length and try again.');
        } else {
          setNotice('The chat could not complete that action. Please try again.');
        }
      }
    } catch {
      setNotice('The chat server sent a message the app could not read.');
    }
  }

  function startDirectChat(targetUserId: number) {
    if (!sessionUser) { setProfileOpen(true); return; }
    clearChatRequestTimeout();
    localStorage.setItem(lastConversationKey(sessionUser.id), String(targetUserId));
    if (activeChatTargetRef.current !== undefined && activeChatTargetRef.current !== targetUserId) {
      for (const [clientId, pending] of retryMessagesRef.current) {
        if (pending.targetUserId === activeChatTargetRef.current) retryMessagesRef.current.delete(clientId);
      }
    }
    setDirectChatOpen(true);
    setMobileChatOpen(true);
    setMobileDockMode('compose');
    setDraft('');
    setStrangerTyping(false);
    setChatPeer(directoryPeople.find((person) => person.id === targetUserId) ?? selectedPerson);
    setChatMessages([]);
    shouldAutoScrollRef.current = true;
    setChatStatus('connecting');
    pendingTargetRef.current = targetUserId;
    activeChatTargetRef.current = targetUserId;
    requestedTargetRef.current = targetUserId;
    chatRequestIdRef.current = '';
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      pendingTargetRef.current = undefined;
      requestDirectChat(socket, targetUserId);
    } else if (socket?.readyState === WebSocket.CONNECTING) {
    } else {
      setChatStatus('connecting');
    }
  }

  function updateDraft(value: string) {
    setDraft(value);
    const socket = socketRef.current;
    if (!directChatOpen || chatStatus !== 'connected' || socket?.readyState !== WebSocket.OPEN) return;
    const targetUserId = activeChatTargetRef.current;
    if (targetUserId === undefined) return;
    socket.send(JSON.stringify({ type: 'typing', target_user_id: targetUserId, is_typing: value.length > 0 }));
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'typing', target_user_id: targetUserId, is_typing: false }));
    }, 1500);
  }

  function appendEmoji(emoji: string) {
    const addition = `${draft ? ' ' : ''}${emoji}`;
    if (draft.length + addition.length <= 2000) updateDraft(`${draft}${addition}`);
  }

  async function beginGoogleSignup() {
    setProfileError('');
    setGoogleSignupBusy(true);
    try {
      const response = await fetch('/api/v1/auth/google/start?flow=signup', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
      const result = await readApiJson<{ authorization_url?: string; error?: { message?: string } }>(response);
      if (!response.ok || !result.authorization_url || new URL(result.authorization_url).origin !== 'https://accounts.google.com') {
        throw new Error(result.error?.message ?? 'Google sign-in could not be started. Please try again later.');
      }
      window.location.assign(result.authorization_url);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'Google sign-in could not be started. Please try again later.');
    } finally {
      setGoogleSignupBusy(false);
    }
  }

  function startProfile(event: FormEvent) {
    event.preventDefault();
    const needsTurnstile = !sessionUser && signupMethod !== 'google-verified';
    if (needsTurnstile && !signupTurnstileToken) {
      setProfileError('Complete the Cloudflare security check before continuing.');
      return;
    }
    setProfileError('');
    setProfileSaving(true);
    const endpoint = sessionUser ? '/api/v1/me' : '/api/v1/sessions';
    fetch(endpoint, {
      method: sessionUser ? 'PUT' : 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ age: Number(profileAge), username: profileName.trim() || null, gender: profileGender, accepted_terms: true, ...(!sessionUser && signupMethod !== 'google-verified' ? { turnstile_token: signupTurnstileToken } : {}) }),
    }).then(async (response) => {
      const result = await readApiJson<{ user?: ServerProfile; error?: { message?: string } }>(response);
      if (!response.ok || !result.user) throw new Error(result.error?.message ?? 'Could not save your profile.');
      if (!sessionUser) trackGuestSessionCreated();
      setSessionUser(result.user);
      setProfileName(result.user.username);
      setProfileAge(String(result.user.age));
      setProfileGender(result.user.gender);
      localStorage.setItem('strangerchat-profile', result.user.username);
      localStorage.setItem('strangerchat-profile-age', String(result.user.age));
      localStorage.setItem('strangerchat-profile-gender', result.user.gender);
      setProfileOpen(false);
      setSignupMethod('choose');
      setNotice(`Welcome, ${result.user.username}`);
    }).catch((error) => {
      setProfileError(error instanceof Error ? error.message : 'Could not save your profile.');
    }).finally(() => {
      setProfileSaving(false);
      if (!sessionUser) { setSignupTurnstileToken(''); setSignupWidgetKey(value => value + 1); }
    });
  }

  async function submitReport(event: FormEvent) {
    event.preventDefault();
    setReportError('');
    setReportSaving(true);
    try {
      const response = await fetch('/api/v1/reports', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: new FormData(event.currentTarget as HTMLFormElement).get('reason'), note: reportNote, target_user_id: activePerson.id }),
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
    if (!chatPeer) return;
    try {
      const response = await fetch(`/api/v1/blocks/${chatPeer.id}`, { method: 'PUT', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not block this person. Try again.');
      setReportOpen(false);
      if (sessionUser) localStorage.removeItem(lastConversationKey(sessionUser.id));
      activeChatTargetRef.current = undefined;
      pendingTargetRef.current = undefined;
      requestedTargetRef.current = undefined;
      socketRef.current?.close();
      socketRef.current = null;
      setChatStatus('idle');
      setChatPeer(null);
      setDirectChatOpen(false);
      setMobileChatOpen(false);
      setNotice(`${chatPeer.name} was blocked for this session.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not block this person.');
    }
  }

  return <div className={`app-shell${mobileChatOpen ? ' mobile-chat-open' : ''}${mobileComposerMode ? ' mobile-chat-composing' : ''}${hasSentMessage ? ' has-user-message' : ''}`} aria-busy={profileLoading}>
    <aside className="rail" aria-label="Main navigation">
      <a className="brand-mark" href="#home" aria-label="StrangerChat home"><Icon name="chat" size={22} /></a>
      <nav className="rail-nav">
        <button className={`rail-button${section === 'people' ? ' rail-active' : ''}`} onClick={() => { setSection('people'); setFilterInbox(false); }} aria-label="Discover people" aria-current={section === 'people' ? 'page' : undefined}><Icon name="people" /><span>Discover</span></button>
      <button className={`rail-button${section === 'inbox' ? ' rail-active' : ''}`} onClick={() => { setSection('inbox'); setFilterInbox(true); }} aria-label={unreadTotal > 0 ? `Open inbox, ${unreadTotal} unread conversations` : 'Open inbox'} aria-current={section === 'inbox' ? 'page' : undefined}><Icon name="chat" /><span>Inbox</span>{unreadTotal > 0 && <i className={`rail-badge${inboxHasNewMessage ? ' rail-badge-new' : ''}`} />}</button>
      </nav>
      <div className="rail-bottom">
        <button className="rail-button theme-button" onClick={() => setDark((value) => !value)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={dark ? 'sun' : 'moon'} /><span>Theme</span></button>
        <button className="profile-avatar" onClick={() => window.location.assign('/profile')} aria-label="Open your profile">{sessionAvatarSource ? <img src={sessionAvatarSource} alt="" /> : (sessionUser?.display_name?.trim() || profileName || 'Y')[0].toUpperCase()}</button>
      </div>
      <div className="rail-mobile-actions">
        <button className="icon-button" onClick={() => setDark((value) => !value)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={dark ? 'sun' : 'moon'} /></button>
        <button className="profile-avatar" onClick={() => window.location.assign('/profile')} aria-label="Open your profile">{sessionAvatarSource ? <img src={sessionAvatarSource} alt="" /> : (sessionUser?.display_name?.trim() || profileName || 'Y')[0].toUpperCase()}</button>
      </div>
    </aside>

    <main className="workspace" id="home">
      <section className={`directory${mobileChatOpen ? ' directory-hidden' : ''}`} aria-label={section === 'people' ? 'People' : 'Inbox'}>
        <header className="directory-header">
      <div className="directory-tabs"><button className={!filterInbox ? 'tab-active' : ''} onClick={() => { setFilterInbox(false); setSection('people'); }}>Users <span>{onlineUserCount}</span></button><button className={`${filterInbox ? 'tab-active ' : ''}${inboxHasNewMessage ? 'inbox-has-new' : ''}`} onClick={() => { setFilterInbox(true); setSection('inbox'); }} aria-label={unreadTotal > 0 ? `Inbox, ${unreadTotal} unread conversations` : 'Inbox'}>Inbox <span>{unreadTotal}</span></button></div>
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
          {directChatOpen && activePerson.googleVerified ? <a className="conversation-profile-link conversation-avatar-link" href={`/profile?user=${activePerson.id}`} aria-label={`View ${activePerson.name}'s profile`}><Avatar person={activePerson} small /></a> : <Avatar person={activePerson} small />}
          <div className="conversation-person"><strong>{directChatOpen ? activePerson.googleVerified ? <a className="conversation-profile-link" href={`/profile?user=${activePerson.id}`}>{chatPeer ? `${chatPeer.name}, ${chatPeer.age}` : `${activePerson.name}, ${activePerson.age}`}</a> : chatPeer ? `${chatPeer.name}, ${chatPeer.age}` : `${activePerson.name}, ${activePerson.age}` : 'Choose someone to chat'}</strong><span><i className={activePerson.online ? 'presence-mini is-online' : 'presence-mini'} />{conversationStatusLabel}{directChatOpen && <><span className="header-dot">·</span><span className="country-code" title={activePerson.country}>{activeCountryFlag && <img className="country-flag" src={activeCountryFlag} alt="" aria-hidden="true" />}{activePerson.countryCode === 'ZZ' ? activePerson.country : activePerson.countryCode}</span></>}</span></div>
          <div className="conversation-actions">{directChatOpen && chatStatus === 'connected' && <button className="safety-action block-action" onClick={blockActivePerson}><span>Block</span></button>}{directChatOpen && <button className="safety-action" disabled={chatStatus !== 'connected'} onClick={() => { setReported(false); setReportError(''); setReportNote(''); setReportOpen(true); }}><Icon name="flag" size={17} /><span>Report</span></button>}</div>
        </header>
        <div className="conversation-context"><span className="context-lock"><Icon name="shield" size={15} /></span><span>Direct one-to-one chat. Keep personal details private.</span><button onClick={() => setNotice('Never share your address, passwords, or financial details with someone you just met.')}>Learn more</button></div>
        <div className="chat-body" ref={chatBodyRef} onScroll={(event) => {
          const element = event.currentTarget;
          shouldAutoScrollRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100;
        }} aria-live="polite">
          {directChatOpen && historyHasMore && <button className="load-older-messages" type="button" onClick={loadOlderHistory} disabled={historyLoading}>{historyLoading ? 'Loading older messages…' : 'Load older messages'}</button>}
          <div className="day-divider"><span />Conversation history<span /></div>
          {activePerson.messages.map((message) => <div key={message.id} className={`message-row ${message.from === 'me' ? 'message-mine' : 'message-theirs'}`}>
            {message.from === 'them' && (directChatOpen && activePerson.googleVerified ? <a className="conversation-profile-link conversation-avatar-link" href={`/profile?user=${activePerson.id}`} aria-label={`View ${activePerson.name}'s profile`}><Avatar person={activePerson} small /></a> : <Avatar person={activePerson} small />)}
            <div className="message-content"><div className="message-bubble">{message.text}</div><span className="message-meta">{message.time}{message.from === 'me' && (message.sending ? <span aria-label="Sending"> · Sending</span> : message.failed ? <span className="message-failed" role="status"> · Not sent</span> : message.uncertain ? <span role="status"> · Delivery unknown</span> : message.delivered ? <span className="message-read" aria-label="Delivered"> · Delivered <Icon name="check" size={13} /></span> : <span aria-label="Saved by server"> · Saved <Icon name="check" size={13} /></span>)}</span></div>
          </div>)}
          {strangerTyping && <div className="typing-indicator"><Avatar person={activePerson} small /><span><i /><i /><i /></span><em>{chatPeer?.name ?? 'They'} are typing</em></div>}
          {!directChatOpen && <div className="conversation-empty"><span className="empty-icon"><Icon name="people" /></span><strong>Choose someone from the users list</strong><p>See who's online, then open their profile to start a direct chat.</p></div>}
        </div>
        <div className="composer-wrap">
          <div className="composer-suggestions" aria-hidden={hasSentMessage} inert={hasSentMessage}><span>Try saying</span>{['Hey, how is your day?', 'What are you into?'].map((suggestion) => <button key={suggestion} onClick={() => updateDraft(suggestion)}>{suggestion}</button>)}</div>
          <form className="composer" onSubmit={sendMessage}><textarea value={draft} onChange={(event) => updateDraft(event.target.value)} onKeyDown={handleComposerKey} rows={1} placeholder={!directChatOpen ? 'Write a message…' : chatStatus === 'connected' ? 'Write a message…' : chatStatus === 'connecting' || chatStatus === 'disconnected' ? 'Reconnecting to chat…' : 'Choose someone to chat'} aria-label="Write a message" maxLength={2000} disabled={!directChatOpen || chatStatus !== 'connected'} /><EmojiPickerControl dark={dark} disabled={!directChatOpen || chatStatus !== 'connected'} onSelect={appendEmoji} /><button type="submit" className="send-button" disabled={!draft.trim() || !directChatOpen || chatStatus !== 'connected'} aria-label="Send message"><Icon name="send" size={18} /></button></form>
          <p className="composer-hint">Press <kbd>Enter</kbd> to send <span>·</span> <kbd>Shift + Enter</kbd> for a new line</p>
        </div>
      </section>
    </main>

    <div className={`mobile-dock${hasSentMessage ? ' has-user-message' : ''}`}>
      <nav className={`mobile-bottom-nav mobile-dock-view${filterInbox ? ' mobile-bottom-nav-inbox' : ''}${mobileComposerMode ? ' mobile-dock-view-hidden' : ''}`} aria-label="Mobile navigation" aria-hidden={mobileComposerMode} inert={mobileComposerMode}>
        <svg className="mobile-nav-surface" viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true"><path d="M32 0h98c21 0 23 25 50 25s29-25 50-25h98a32 32 0 0 1 32 32v0a32 32 0 0 1-32 32H32A32 32 0 0 1 0 32v0A32 32 0 0 1 32 0Z" /></svg>
        <button className="mobile-nav-item mobile-nav-profile" onClick={() => window.location.assign('/profile')} aria-label="Open your profile">{sessionAvatarSource ? <img src={sessionAvatarSource} alt="" aria-hidden="true" decoding="async" /> : <UserRound size={20} strokeWidth={1.8} aria-hidden="true" />}</button>
        <button className={`mobile-nav-item mobile-nav-inbox${filterInbox ? ' mobile-nav-active' : ''}`} onClick={() => { setSection('inbox'); setFilterInbox(true); setMobileChatOpen(false); setMobileDockMode('navigation'); }} aria-label={unreadTotal > 0 ? `Inbox, ${unreadTotal} unread conversations` : 'Inbox'} aria-current={filterInbox ? 'page' : undefined}><Icon name="mail" size={20} />{unreadTotal > 0 && <span className={`mobile-nav-badge${inboxHasNewMessage ? ' mobile-nav-badge-new' : ''}`}>{unreadTotal > 9 ? '9+' : unreadTotal}</span>}</button>
        <span className="mobile-nav-spacer" aria-hidden="true" />
        <button className="mobile-nav-item mobile-nav-settings" onClick={() => setDark((value) => !value)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={dark ? 'moon' : 'sun'} size={20} /></button>
        {mobileChatOpen && directChatOpen
          ? <button className="mobile-nav-item mobile-nav-return" onClick={() => setMobileDockMode('compose')} aria-label="Return to chat composer"><MessageCircle size={20} strokeWidth={1.8} aria-hidden="true" /></button>
          : <a className="mobile-nav-item mobile-nav-support" href="/contact" aria-label="Support"><LifeBuoy size={20} strokeWidth={1.8} aria-hidden="true" /></a>}
        <button className={`mobile-nav-home${!filterInbox ? ' mobile-nav-home-active' : ''}`} onClick={() => { setSection('people'); setFilterInbox(false); setMobileChatOpen(false); setMobileDockMode('navigation'); }} aria-label="Home, discover people" aria-current={!filterInbox ? 'page' : undefined}><House size={22} strokeWidth={1.8} aria-hidden="true" /></button>
        <span className="mobile-nav-indicator" aria-hidden="true" />
      </nav>
      {mobileChatOpen && directChatOpen && <div className={`mobile-chat-dock mobile-dock-view${mobileComposerMode ? '' : ' mobile-dock-view-hidden'}`} aria-hidden={!mobileComposerMode} inert={!mobileComposerMode}>
        <div className="composer-suggestions" aria-hidden={hasSentMessage} inert={hasSentMessage}><span>Try saying</span>{['Hey, how is your day?', 'What are you into?'].map((suggestion) => <button key={suggestion} onClick={() => updateDraft(suggestion)}>{suggestion}</button>)}</div>
        <form className="composer mobile-dock-composer" onSubmit={sendMessage}>
          <button type="button" className="composer-tool mobile-dock-toggle" onClick={() => setMobileDockMode('navigation')} aria-label="Show navigation"><Menu size={19} aria-hidden="true" /></button>
          <textarea value={draft} onChange={(event) => updateDraft(event.target.value)} onKeyDown={handleComposerKey} rows={1} placeholder={chatStatus === 'connected' ? 'Write a message…' : chatStatus === 'connecting' ? 'Reconnecting to chat…' : 'Choose someone online to chat'} aria-label="Write a message" maxLength={2000} disabled={chatStatus !== 'connected'} />
          <EmojiPickerControl dark={dark} disabled={chatStatus !== 'connected'} onSelect={appendEmoji} />
          <button type="submit" className="send-button" disabled={!draft.trim() || chatStatus !== 'connected'} aria-label="Send message"><Icon name="send" size={18} /></button>
        </form>
      </div>}
    </div>

    {profileOpen && <div className="modal-backdrop" role="presentation"><section className="modal-card profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title"><button className="modal-close icon-button" aria-label="Close profile setup" onClick={() => { if (sessionUser) setProfileOpen(false); }}><Icon name="close" /></button><span className="modal-mark"><Icon name="chat" size={24} /></span>{!sessionUser && signupMethod === 'choose' ? <><span className="eyebrow">Welcome to strangerchat</span><h2 id="profile-title">How would you like to join?</h2><p>Chat anonymously as a guest, or use Google to verify your account and unlock profile editing.</p><div className="signup-methods"><button className="signup-method-card" type="button" onClick={() => { setSignupMethod('guest'); setProfileError(''); }}><span className="signup-method-icon"><UserRound size={20} aria-hidden="true" /></span><span className="signup-method-copy"><strong>Continue as a guest</strong><small>Start chatting without linking an account.</small></span><span className="signup-method-arrow" aria-hidden="true">→</span></button><button className="signup-method-card" type="button" disabled={googleSignupBusy} onClick={() => void beginGoogleSignup()}><span className="signup-method-icon"><img src="/google.svg" alt="" /></span><span className="signup-method-copy"><strong>{googleSignupBusy ? 'Opening Google…' : 'Continue with Google'}</strong><small>Verify your email, then create your chat profile.</small></span><span className="signup-method-arrow" aria-hidden="true">→</span></button></div>{profileError && <p className="field-error" role="alert">{profileError}</p>}<p className="signup-method-note">Your chat profile stays linked to this browser session. Google verification does not restore a session after it expires.</p></> : <><button className="signup-back-button" type="button" onClick={() => { setSignupMethod('choose'); setProfileError(''); }} hidden={Boolean(sessionUser) || signupMethod !== 'guest'}>← Choose another option</button><span className="eyebrow">{signupMethod === 'google-verified' && !sessionUser ? 'GOOGLE VERIFIED' : 'Welcome to strangerchat'}</span><h2 id="profile-title">{signupMethod === 'google-verified' && !sessionUser ? <>Finish your profile<br />and say hello.</> : <>Good conversations<br />start with hello.</>}</h2><p>{signupMethod === 'google-verified' && !sessionUser ? 'Your Google account is verified. Choose your username, age, and gender to complete account creation.' : 'Choose a name and we’ll find a friendly face to start with. You can stay anonymous.'}</p><form onSubmit={startProfile}><label className="field-label" htmlFor="profile-name">Username (optional)</label><input className="text-field" id="profile-name" autoComplete="nickname" maxLength={20} value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="3–20 letters, numbers, or underscores" disabled={Boolean(sessionUser)} aria-describedby="profile-name-note" /><small className="profile-name-note" id="profile-name-note">{sessionUser ? 'This username is permanent. Only an administrator can delete your profile.' : 'Choose carefully: usernames cannot be changed after you create your profile.'}</small><div className="profile-fields"><div><label className="field-label" htmlFor="profile-age">Your age</label><input className="text-field" id="profile-age" type="number" inputMode="numeric" min="18" max="99" value={profileAge} onChange={(event) => setProfileAge(event.target.value)} placeholder="18+" required /></div><fieldset className="gender-field"><legend className="field-label">Gender</legend><div className="gender-options">{(['Female', 'Male'] as const).map((gender) => <label key={gender} className={profileGender === gender ? 'gender-selected' : ''}><input type="radio" name="profile-gender" value={gender} checked={profileGender === gender} onChange={() => setProfileGender(gender)} required /><span>{gender}</span></label>)}</div></fieldset></div>{!sessionUser && <p className="age-terms-note">By continuing, you confirm that you are 18 or older and agree to the <a href="/terms" target="_blank" rel="noreferrer">Terms</a> and <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</p>}{!sessionUser && signupMethod !== 'google-verified' && <div className="turnstile-wrap">{turnstileConfig?.enabled && turnstileConfig.site_key ? <TurnstileWidget key={signupWidgetKey} siteKey={turnstileConfig.site_key} action="signup" onToken={setSignupTurnstileToken} onError={() => setProfileError('Cloudflare verification could not load. Please refresh and try again.')} /> : <p className="turnstile-message">{turnstileConfig ? 'Cloudflare bot protection is not configured. Please try again later.' : 'Loading security check…'}</p>}</div>}{profileError && <p className="field-error" role="alert">{profileError}</p>}<button className="primary-button" type="submit" disabled={profileSaving || (!sessionUser && signupMethod !== 'google-verified' && (!turnstileConfig?.enabled || !signupTurnstileToken))}>{profileSaving ? 'Saving profile…' : sessionUser ? 'Save profile' : signupMethod === 'google-verified' ? 'I’m 18+ — agree & create account' : 'I’m 18+ — agree & start chatting'} <span>→</span></button></form><div className="modal-safety"><Icon name="shield" size={16} /> Session stays available for 29 days after your last activity; chat history stays saved unless the profile is deleted.</div></>}</section></div>}

    {reportOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportOpen(false); }}><section className="modal-card report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title"><button className="modal-close icon-button" aria-label="Close report dialog" onClick={() => setReportOpen(false)}><Icon name="close" /></button>{reported ? <><span className="report-success"><Icon name="check" /></span><span className="eyebrow">Thanks for helping keep chat safe</span><h2 id="report-title">Report received</h2><p>Your report has been saved for moderation review. Reports that someone may be under 18 immediately restrict that account pending review.</p><div className="report-actions"><button className="secondary-button" onClick={blockActivePerson}>Block {activePerson.name}</button><button className="primary-button" onClick={() => setReportOpen(false)}>Done</button></div></> : <><span className="modal-mark report-mark"><Icon name="flag" /></span><span className="eyebrow">Help keep this community safe</span><h2 id="report-title">Report {activePerson.name}</h2><p>Choose the reason that best describes what happened. Reports are private.</p><form onSubmit={submitReport}><fieldset className="reason-list"><legend className="sr-only">Reason for report</legend>{['Inappropriate messages', 'Harassment or bullying', 'Looks under 18', 'Spam or scam', 'Something else'].map((reason, index) => <label key={reason}><input type="radio" name="reason" value={reason} required defaultChecked={index === 0} /><span>{reason}</span></label>)}</fieldset><label className="field-label" htmlFor="report-note">Additional details (optional)</label><textarea className="text-field report-note" id="report-note" value={reportNote} onChange={(event) => setReportNote(event.target.value)} maxLength={1000} rows={3} placeholder="Share relevant context" />{reportError && <p className="field-error" role="alert">{reportError}</p>}<button className="primary-button report-submit" type="submit" disabled={reportSaving}>{reportSaving ? 'Sending…' : 'Send report'}</button></form></>}</section></div>}

    {messageAlert && <button className="message-alert" onClick={() => { setSection('inbox'); setFilterInbox(true); setMobileChatOpen(false); setMessageAlert(''); }} aria-label={`${messageAlert} sent you a message. Open inbox.`}><span className="message-alert-icon"><MessageCircle size={18} aria-hidden="true" /></span><span className="message-alert-copy"><strong>{messageAlert}</strong><small>Sent you a message · Open inbox</small></span><span className="message-alert-arrow" aria-hidden="true">→</span></button>}
    {notice && <div className="toast" role="status"><Icon name="shield" size={17} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><Icon name="close" size={15} /></button></div>}

    {showLoadingScreen && <div className={`boot-screen${profileLoading ? '' : ' boot-screen-leaving'}`} role="status" aria-live="polite" aria-hidden={!profileLoading}>
      <span className="boot-mark" aria-hidden="true"><img src="/strangerchat-mark.png" alt="" /></span>
      <span className="boot-wordmark">StrangerChat</span>
      <span className="boot-spinner" aria-hidden="true" />
      <span className="boot-caption">Getting your space ready…</span>
    </div>}
  </div>;
}

export default App;
