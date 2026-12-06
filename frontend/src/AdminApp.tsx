import { useCallback, useEffect, useState, type FormEvent } from 'react';
import './styles/admin.css';
import TurnstileWidget from './components/TurnstileWidget';

type Report = { report_id: number; reporter_username: string; target_username: string; target_id: number; reason: string; note?: string; created_at: number; status: string; review_note?: string; reviewed_by?: string };
type User = { id: number; username: string; age: number; gender: string; country: string; online: boolean; busy: boolean; restricted: boolean; last_seen_at: number; expires_at: number };
type Audit = { actor: string; action: string; target_type: string; target_id: string; note?: string; created_at: number };
type Overview = { username: string; users: number; online: number; restricted: number; open_reports: number; recent_activity: Audit[] };
type IpReview = { user: User; ip: string | null; banned: boolean; loading: boolean };
type IpBan = { ip: string; reason: string; expires_at: number | null; created_by: string };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1/admin${path}`, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers } });
  const type = response.headers.get('content-type') ?? '';
  const result = type.includes('application/json') ? await response.json() : {};
  if (!response.ok) throw new Error(result?.error?.message ?? `Request failed (${response.status})`);
  return result as T;
}
function dateTime(seconds: number) { return new Date(seconds * 1000).toLocaleString(); }

export default function AdminApp() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [turnstileLoaded, setTurnstileLoaded] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [activeTab, setActiveTab] = useState<'overview' | 'reports' | 'users' | 'ip-bans' | 'audit'>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [ipBans, setIpBans] = useState<IpBan[]>([]);
  const [reportStatus, setReportStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [ipReview, setIpReview] = useState<IpReview | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState('30');
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/v1/security/turnstile', { credentials: 'same-origin', cache: 'no-store' })
      .then(response => response.json())
      .then((config: { enabled?: boolean; site_key?: string }) => {
        if (live) { setTurnstileSiteKey(config.enabled ? config.site_key ?? null : null); setTurnstileLoaded(true); }
      })
      .catch(() => { if (live) setTurnstileLoaded(true); });
    return () => { live = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [summary, reportData, userData, auditData] = await Promise.all([
        api<Overview>('/overview'), api<{ reports: Report[] }>(`/reports?status=${reportStatus}`),
        api<{ users: User[] }>(`/users?q=${encodeURIComponent(search)}`), api<{ events: Audit[] }>('/audit'),
      ]);
      setOverview(summary); setReports(reportData.reports); setUsers(userData.users); setAudit(auditData.events);
    } finally { setLoading(false); }
  }, [reportStatus, search]);

  const loadIpBans = useCallback(async () => {
    setLoading(true);
    try { const result = await api<{ bans: IpBan[] }>('/ip-bans'); setIpBans(result.bans); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    let live = true;
    api<{ configured: boolean }>('/status').then(async value => {
      if (!live) return; setConfigured(value.configured);
      if (value.configured) {
        try { await api('/session'); if (live) { setAuthenticated(true); await load(); } }
        catch { if (live) setAuthenticated(false); }
      }
    }).catch(reason => live && setError(reason.message));
    return () => { live = false; };
  }, []);

  useEffect(() => { if (authenticated) load().catch(reason => setError(reason.message)); }, [authenticated, load]);
  useEffect(() => { if (authenticated && activeTab === 'ip-bans') loadIpBans().catch(reason => setError(reason.message)); }, [authenticated, activeTab, loadIpBans]);

  useEffect(() => {
    if (!ipReview) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) setIpReview(null); };
    document.addEventListener('keydown', closeOnEscape);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', closeOnEscape); document.body.style.overflow = ''; };
  }, [Boolean(ipReview), busy]);

  async function signIn(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    if (!turnstileToken) { setBusy(false); setError('Complete the Cloudflare security check before signing in.'); return; }
    try { await api('/login', { method: 'POST', body: JSON.stringify({ username, password, turnstile_token: turnstileToken }) }); setPassword(''); setAuthenticated(true); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Sign in failed.'); }
    finally { setBusy(false); setTurnstileToken(''); setTurnstileResetKey(value => value + 1); }
  }
  async function signOut() {
    try { await api('/session', { method: 'DELETE' }); } catch { /* The server may already have expired the session. */ }
    setAuthenticated(false); setOverview(null);
  }
  async function updateReport(report: Report, status: string) {
    const note = window.prompt('Optional moderation note:', report.review_note ?? '') ?? undefined;
    if (note === undefined) return;
    try { await api(`/reports/${report.report_id}`, { method: 'PUT', body: JSON.stringify({ status, note }) }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update report.'); }
  }
  async function setRestriction(user: User) {
    try {
      if (user.restricted) await api(`/users/${user.id}/restriction`, { method: 'DELETE' });
      else {
        const reason = window.prompt(`Reason for restricting ${user.username}:`);
        if (!reason) return;
        await api(`/users/${user.id}/restriction`, { method: 'PUT', body: JSON.stringify({ reason }) });
      }
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update account restriction.'); }
  }

  async function deleteUser(user: User) {
    const confirmed = window.confirm(`Permanently delete ${user.username}'s profile and chat history? This cannot be undone. Moderation reports will be retained.`);
    if (!confirmed) return;
    setDeletingUserId(user.id); setError('');
    try { await api(`/users/${user.id}`, { method: 'DELETE' }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete this profile.'); }
    finally { setDeletingUserId(null); }
  }

  async function revealIp(user: User) {
    setBanReason(''); setIpReview({ user, ip: null, banned: false, loading: true });
    try {
      const details = await api<{ ip: string; banned: boolean }>(`/users/${user.id}/ip`);
      setIpReview({ user, ip: details.ip, banned: details.banned, loading: false });
      if (!details.ip) setError('No IP address is available for this session.');
    } catch (reason) {
      setIpReview({ user, ip: null, banned: false, loading: false });
      setError(reason instanceof Error ? reason.message : 'Could not load the protected IP address.');
    }
  }

  async function banIp(event: FormEvent) {
    event.preventDefault();
    if (!ipReview?.ip) return;
    setBusy(true); setError('');
    try {
      await api('/ip-bans', { method: 'POST', body: JSON.stringify({ ip: ipReview.ip, reason: banReason, duration_days: Number(banDuration) }) });
      setIpReview(null); setBanReason(''); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not ban this IP address.'); }
    finally { setBusy(false); }
  }

  async function releaseIpBan() {
    if (!ipReview?.ip) return;
    setBusy(true); setError('');
    try {
      await releaseIpBanAddress(ipReview.ip);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not lift this IP ban.'); }
    finally { setBusy(false); }
  }

  async function releaseIpBanAddress(ip: string) {
    await api('/ip-bans', { method: 'DELETE', body: JSON.stringify({ ip }) });
    setIpReview(current => current?.ip === ip ? { ...current, banned: false } : current);
    await loadIpBans();
  }

  if (configured === null) return <main className="admin-shell"><section className="admin-locked"><span className="admin-mark">SC</span><p className="admin-kicker">OWNER CONTROL ROOM</p><h1>{error ? 'Admin portal unavailable' : 'Checking access…'}</h1>{!error && <span className="admin-spinner" aria-label="Loading" />}<p>{error || 'Connecting securely to the backend.'}</p>{error && <button className="admin-primary" onClick={() => window.location.reload()}>Try again</button>}</section></main>;
  if (!configured) return <main className="admin-shell"><section className="admin-locked"><span className="admin-mark">SC</span><p className="admin-kicker">OWNER CONTROL ROOM</p><h1>Admin access is not configured</h1><p>Set <code>ADMIN_USERNAME</code> and an Argon2 <code>ADMIN_PASSWORD_HASH</code> on the backend server, then restart it.</p><a href="/">Return to StrangerChat</a></section></main>;
  if (!authenticated) return <main className="admin-shell"><form className="admin-login" onSubmit={signIn}><span className="admin-mark">SC</span><p className="admin-kicker">PRIVATE · OWNER ONLY</p><h1>Welcome back.</h1><p>Sign in to review reports and manage the community.</p><label>Admin username<input autoComplete="username" required value={username} onChange={event => setUsername(event.target.value)} /></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>{turnstileSiteKey ? <TurnstileWidget key={turnstileResetKey} siteKey={turnstileSiteKey} action="admin_login" onToken={setTurnstileToken} onError={() => setError('Cloudflare verification could not load. Refresh and try again.')} /> : <p className="admin-captcha-message">{turnstileLoaded ? 'Cloudflare bot protection is not configured. Admin sign-in is unavailable.' : 'Loading security check…'}</p>}{error && <div className="admin-error" role="alert">{error}</div>}<button className="admin-primary" disabled={busy || !turnstileToken}>{busy ? 'Signing in…' : 'Sign in securely'}</button><a href="/">Back to StrangerChat</a></form></main>;

  return <main className="admin-shell admin-dashboard"><header className="admin-topbar"><a className="admin-brand" href="/"><span className="admin-mark">SC</span><span>StrangerChat<small>OWNER CONSOLE</small></span></a><div className="admin-top-actions"><span>Signed in as <b>{overview?.username ?? username}</b></span><button onClick={signOut}>Sign out</button></div></header>
    <div className="admin-layout"><aside className="admin-sidebar"><p className="admin-kicker">WORKSPACE</p>{(['overview', 'reports', 'users', 'ip-bans', 'audit'] as const).map(tab => <button className={activeTab === tab ? 'selected' : ''} key={tab} onClick={() => setActiveTab(tab)}>{tab === 'overview' ? 'Overview' : tab === 'reports' ? 'Moderation reports' : tab === 'users' ? 'User directory' : tab === 'ip-bans' ? 'IP bans' : 'Audit trail'}{tab === 'reports' && overview?.open_reports ? <i>{overview.open_reports}</i> : null}</button>)}<div className="admin-side-note">Private owner tools<br />Changes are recorded in the audit trail.</div></aside>
      <section className="admin-content" aria-busy={loading}><div className="admin-page-heading"><div><p className="admin-kicker">COMMUNITY OPERATIONS</p><h1>{activeTab === 'overview' ? 'Overview' : activeTab === 'reports' ? 'Moderation reports' : activeTab === 'users' ? 'User directory' : activeTab === 'ip-bans' ? 'IP bans' : 'Audit trail'}</h1><p>Review activity and take care of the StrangerChat community.</p></div><button className="admin-refresh" onClick={() => (activeTab === 'ip-bans' ? loadIpBans() : load()).catch(reason => setError(reason.message))}>Refresh</button></div>{loading && <div className="admin-loading-line" role="status"><span /> Updating workspace…</div>}{error && <div className="admin-error" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
        {activeTab === 'overview' && <><div className="admin-stats">{[['Registered profiles', overview?.users], ['Online now', overview?.online], ['Open reports', overview?.open_reports], ['Restricted accounts', overview?.restricted]].map(([label, value]) => <article className="admin-stat" key={String(label)}><span>{label}</span><strong>{value ?? '—'}</strong></article>)}</div><section className="admin-panel"><div className="admin-panel-heading"><h2>Recent activity</h2><button onClick={() => setActiveTab('audit')}>View audit trail →</button></div><AuditTable events={overview?.recent_activity ?? []} /></section></>}
        {activeTab === 'reports' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Safety inbox</h2><p>Reports are private. Network identifiers are never shown here.</p></div><select value={reportStatus} onChange={event => setReportStatus(event.target.value)}><option value="open">Open</option><option value="reviewed">Reviewed</option><option value="actioned">Actioned</option><option value="dismissed">Dismissed</option><option value="all">All reports</option></select></div><div className="admin-report-list">{reports.length ? reports.map(report => <article className="admin-report" key={report.report_id}><div className="admin-report-head"><span className={`admin-status status-${report.status}`}>{report.status}</span><time>{dateTime(report.created_at)}</time></div><h3>{report.reason}</h3><p><b>{report.reporter_username || 'A user'}</b> reported <b>{report.target_username || `User ${report.target_id}`}</b></p>{report.note && <blockquote>{report.note}</blockquote>}{report.review_note && <p className="admin-review-note">Review note: {report.review_note}</p>}<div className="admin-report-actions">{report.status !== 'reviewed' && <button onClick={() => updateReport(report, 'reviewed')}>Mark reviewed</button>}{report.status !== 'actioned' && <button onClick={() => updateReport(report, 'actioned')}>Take action</button>}{report.status !== 'dismissed' && <button className="quiet" onClick={() => updateReport(report, 'dismissed')}>Dismiss</button>}</div></article>) : <p className="admin-empty">No reports in this view.</p>}</div></section>}
        {activeTab === 'users' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Profiles</h2><p>Search current 29-day sessions, including offline profiles. IP addresses are encrypted, retained with the session, and revealed only on demand.</p></div><input className="admin-search" placeholder="Search username or ID" value={search} onChange={event => setSearch(event.target.value)} /></div><div className="admin-table-wrap"><table><thead><tr><th>User</th><th>Presence</th><th>Country</th><th>Session expires</th><th>Safety and account</th></tr></thead><tbody>{users.map(user => <tr key={user.id}><td><b>{user.username}</b><small>{user.age} · {user.gender} · #{user.id}</small></td><td><span className={user.online ? 'presence-pill online' : 'presence-pill'}>{user.online ? user.busy ? 'In chat' : 'Online' : `Offline · ${dateTime(user.last_seen_at)}`}</span></td><td>{user.country === 'ZZ' ? 'Unknown' : user.country}</td><td>{dateTime(user.expires_at)}</td><td className="admin-user-actions"><button className="admin-small" onClick={() => revealIp(user)}>Review IP</button><button className={user.restricted ? 'admin-small danger' : 'admin-small'} onClick={() => setRestriction(user)}>{user.restricted ? 'Release' : 'Restrict'}</button><button className="admin-small danger" disabled={deletingUserId === user.id} onClick={() => deleteUser(user)}>{deletingUserId === user.id ? 'Deleting…' : 'Delete'}</button></td></tr>)}</tbody></table>{!users.length && <p className="admin-empty">No matching profiles.</p>}</div></section>}
        {activeTab === 'ip-bans' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Enforced IP bans</h2><p>Timed bans expire automatically. Indefinite bans stay until you release them.</p></div></div><div className="admin-table-wrap"><table><thead><tr><th>IP address</th><th>Reason</th><th>Created by</th><th>Expires</th><th>Action</th></tr></thead><tbody>{ipBans.map(ban => <tr key={ban.ip}><td><code>{ban.ip}</code></td><td>{ban.reason}</td><td>{ban.created_by}</td><td>{ban.expires_at ? dateTime(ban.expires_at) : 'Indefinite'}</td><td><button className="admin-small danger" onClick={() => releaseIpBanAddress(ban.ip).catch(reason => setError(reason.message))}>Lift ban</button></td></tr>)}</tbody></table>{!ipBans.length && <p className="admin-empty">No active IP bans.</p>}</div></section>}
        {activeTab === 'audit' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Administrative changes</h2><p>Recent sign-ins, report decisions, restrictions, and profile deletions.</p></div></div><AuditTable events={audit} /></section>}
      </section>
    </div>
    {ipReview && <div className="admin-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setIpReview(null); }}><section className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="ip-modal-title"><button type="button" className="admin-modal-close" aria-label="Close dialog" onClick={() => setIpReview(null)}>×</button><p className="admin-kicker">RESTRICTED NETWORK DATA</p><h2 id="ip-modal-title">IP review</h2><p className="admin-modal-copy">This address is private user data. Reveal access is recorded in the audit trail.</p>{ipReview.loading ? <div className="admin-modal-loading"><span className="admin-spinner" /> Decrypting session IP…</div> : ipReview.ip ? <><div className="admin-ip-value"><span>{ipReview.user.username}</span><code>{ipReview.ip}</code><small>{ipReview.banned ? 'This IP is currently banned.' : 'This IP is not currently banned.'}</small></div>{ipReview.banned ? <button type="button" className="admin-primary admin-lift-ban" disabled={busy} onClick={releaseIpBan}>{busy ? 'Lifting ban…' : 'Lift IP ban'}</button> : <form className="admin-ban-form" onSubmit={banIp}><label>Reason<input required minLength={3} maxLength={250} value={banReason} onChange={event => setBanReason(event.target.value)} placeholder="Policy or abuse reason" /></label><label>Ban duration<select value={banDuration} onChange={event => setBanDuration(event.target.value)}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="0">Indefinite</option></select></label><button className="admin-primary" disabled={busy}>{busy ? 'Applying ban…' : 'Ban this IP address'}</button></form>}</> : <div className="admin-error">IP unavailable. This may be an older session, or ADMIN_IP_ENCRYPTION_KEY is not configured.</div>}<button type="button" className="admin-modal-secondary" onClick={() => setIpReview(null)}>Close</button></section></div>}
  </main>;
}

function AuditTable({ events }: { events: Audit[] }) { return <div className="admin-table-wrap"><table><thead><tr><th>Action</th><th>Target</th><th>Actor</th><th>Time</th></tr></thead><tbody>{events.map((event, index) => <tr key={`${event.created_at}-${index}`}><td><b>{event.action.replaceAll('_', ' ')}</b>{event.note && <small>{event.note}</small>}</td><td>{event.target_type} · {event.target_id}</td><td>{event.actor}</td><td>{dateTime(event.created_at)}</td></tr>)}</tbody></table>{!events.length && <p className="admin-empty">No activity recorded yet.</p>}</div>; }
