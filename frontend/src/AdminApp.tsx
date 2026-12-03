import { useCallback, useEffect, useState, type FormEvent } from 'react';
import './styles/admin.css';
import TurnstileWidget from './components/TurnstileWidget';

type Report = { report_id: number; reporter_username: string; target_username: string; target_id: number; reason: string; note?: string; created_at: number; status: string; review_note?: string; reviewed_by?: string };
type User = { id: number; username: string; age: number; gender: string; country: string; online: boolean; busy: boolean; restricted: boolean; last_seen_at: number; expires_at: number };
type Audit = { actor: string; action: string; target_type: string; target_id: string; note?: string; created_at: number };
type Overview = { username: string; users: number; online: number; restricted: number; open_reports: number; recent_activity: Audit[] };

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
  const [activeTab, setActiveTab] = useState<'overview' | 'reports' | 'users' | 'audit'>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [reportStatus, setReportStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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
    const [summary, reportData, userData, auditData] = await Promise.all([
      api<Overview>('/overview'), api<{ reports: Report[] }>(`/reports?status=${reportStatus}`),
      api<{ users: User[] }>(`/users?q=${encodeURIComponent(search)}`), api<{ events: Audit[] }>('/audit'),
    ]);
    setOverview(summary); setReports(reportData.reports); setUsers(userData.users); setAudit(auditData.events);
  }, [reportStatus, search]);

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

  if (configured === null) return <main className="admin-shell"><section className="admin-locked"><span className="admin-mark">SC</span><p className="admin-kicker">OWNER CONTROL ROOM</p><h1>{error ? 'Admin portal unavailable' : 'Checking access…'}</h1><p>{error || 'Connecting securely to the backend.'}</p>{error && <button className="admin-primary" onClick={() => window.location.reload()}>Try again</button>}</section></main>;
  if (!configured) return <main className="admin-shell"><section className="admin-locked"><span className="admin-mark">SC</span><p className="admin-kicker">OWNER CONTROL ROOM</p><h1>Admin access is not configured</h1><p>Set <code>ADMIN_USERNAME</code> and an Argon2 <code>ADMIN_PASSWORD_HASH</code> on the backend server, then restart it.</p><a href="/">Return to StrangerChat</a></section></main>;
  if (!authenticated) return <main className="admin-shell"><form className="admin-login" onSubmit={signIn}><span className="admin-mark">SC</span><p className="admin-kicker">PRIVATE · OWNER ONLY</p><h1>Welcome back.</h1><p>Sign in to review reports and manage the community.</p><label>Admin username<input autoComplete="username" required value={username} onChange={event => setUsername(event.target.value)} /></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>{turnstileSiteKey ? <TurnstileWidget key={turnstileResetKey} siteKey={turnstileSiteKey} action="admin_login" onToken={setTurnstileToken} onError={() => setError('Cloudflare verification could not load. Refresh and try again.')} /> : <p className="admin-captcha-message">{turnstileLoaded ? 'Cloudflare bot protection is not configured. Admin sign-in is unavailable.' : 'Loading security check…'}</p>}{error && <div className="admin-error" role="alert">{error}</div>}<button className="admin-primary" disabled={busy || !turnstileToken}>{busy ? 'Signing in…' : 'Sign in securely'}</button><a href="/">Back to StrangerChat</a></form></main>;

  return <main className="admin-shell admin-dashboard"><header className="admin-topbar"><a className="admin-brand" href="/"><span className="admin-mark">SC</span><span>StrangerChat<small>OWNER CONSOLE</small></span></a><div className="admin-top-actions"><span>Signed in as <b>{overview?.username ?? username}</b></span><button onClick={signOut}>Sign out</button></div></header>
    <div className="admin-layout"><aside className="admin-sidebar"><p className="admin-kicker">WORKSPACE</p>{(['overview', 'reports', 'users', 'audit'] as const).map(tab => <button className={activeTab === tab ? 'selected' : ''} key={tab} onClick={() => setActiveTab(tab)}>{tab === 'overview' ? 'Overview' : tab === 'reports' ? 'Moderation reports' : tab === 'users' ? 'User directory' : 'Audit trail'}{tab === 'reports' && overview?.open_reports ? <i>{overview.open_reports}</i> : null}</button>)}<div className="admin-side-note">Private owner tools<br />Changes are recorded in the audit trail.</div></aside>
      <section className="admin-content"><div className="admin-page-heading"><div><p className="admin-kicker">COMMUNITY OPERATIONS</p><h1>{activeTab === 'overview' ? 'Overview' : activeTab === 'reports' ? 'Moderation reports' : activeTab === 'users' ? 'User directory' : 'Audit trail'}</h1><p>Review activity and take care of the StrangerChat community.</p></div><button className="admin-refresh" onClick={() => load().catch(reason => setError(reason.message))}>Refresh</button></div>{error && <div className="admin-error" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
        {activeTab === 'overview' && <><div className="admin-stats">{[['Registered profiles', overview?.users], ['Online now', overview?.online], ['Open reports', overview?.open_reports], ['Restricted accounts', overview?.restricted]].map(([label, value]) => <article className="admin-stat" key={String(label)}><span>{label}</span><strong>{value ?? '—'}</strong></article>)}</div><section className="admin-panel"><div className="admin-panel-heading"><h2>Recent activity</h2><button onClick={() => setActiveTab('audit')}>View audit trail →</button></div><AuditTable events={overview?.recent_activity ?? []} /></section></>}
        {activeTab === 'reports' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Safety inbox</h2><p>Reports are private. Network identifiers are never shown here.</p></div><select value={reportStatus} onChange={event => setReportStatus(event.target.value)}><option value="open">Open</option><option value="reviewed">Reviewed</option><option value="actioned">Actioned</option><option value="dismissed">Dismissed</option><option value="all">All reports</option></select></div><div className="admin-report-list">{reports.length ? reports.map(report => <article className="admin-report" key={report.report_id}><div className="admin-report-head"><span className={`admin-status status-${report.status}`}>{report.status}</span><time>{dateTime(report.created_at)}</time></div><h3>{report.reason}</h3><p><b>{report.reporter_username || 'A user'}</b> reported <b>{report.target_username || `User ${report.target_id}`}</b></p>{report.note && <blockquote>{report.note}</blockquote>}{report.review_note && <p className="admin-review-note">Review note: {report.review_note}</p>}<div className="admin-report-actions">{report.status !== 'reviewed' && <button onClick={() => updateReport(report, 'reviewed')}>Mark reviewed</button>}{report.status !== 'actioned' && <button onClick={() => updateReport(report, 'actioned')}>Take action</button>}{report.status !== 'dismissed' && <button className="quiet" onClick={() => updateReport(report, 'dismissed')}>Dismiss</button>}</div></article>) : <p className="admin-empty">No reports in this view.</p>}</div></section>}
        {activeTab === 'users' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Profiles</h2><p>Search current 29-day sessions, including offline profiles.</p></div><input className="admin-search" placeholder="Search username or ID" value={search} onChange={event => setSearch(event.target.value)} /></div><div className="admin-table-wrap"><table><thead><tr><th>User</th><th>Presence</th><th>Country</th><th>Session expires</th><th>Safety</th></tr></thead><tbody>{users.map(user => <tr key={user.id}><td><b>{user.username}</b><small>{user.age} · {user.gender} · #{user.id}</small></td><td><span className={user.online ? 'presence-pill online' : 'presence-pill'}>{user.online ? user.busy ? 'In chat' : 'Online' : `Offline · ${dateTime(user.last_seen_at)}`}</span></td><td>{user.country === 'ZZ' ? 'Unknown' : user.country}</td><td>{dateTime(user.expires_at)}</td><td><button className={user.restricted ? 'admin-small danger' : 'admin-small'} onClick={() => setRestriction(user)}>{user.restricted ? 'Release' : 'Restrict'}</button></td></tr>)}</tbody></table>{!users.length && <p className="admin-empty">No matching profiles.</p>}</div></section>}
        {activeTab === 'audit' && <section className="admin-panel"><div className="admin-panel-heading"><div><h2>Administrative changes</h2><p>Recent sign-ins, report decisions, and account restrictions.</p></div></div><AuditTable events={audit} /></section>}
      </section>
    </div>
  </main>;
}

function AuditTable({ events }: { events: Audit[] }) { return <div className="admin-table-wrap"><table><thead><tr><th>Action</th><th>Target</th><th>Actor</th><th>Time</th></tr></thead><tbody>{events.map((event, index) => <tr key={`${event.created_at}-${index}`}><td><b>{event.action.replaceAll('_', ' ')}</b>{event.note && <small>{event.note}</small>}</td><td>{event.target_type} · {event.target_id}</td><td>{event.actor}</td><td>{dateTime(event.created_at)}</td></tr>)}</tbody></table>{!events.length && <p className="admin-empty">No activity recorded yet.</p>}</div>; }
