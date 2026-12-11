import { useEffect, useState, type FormEvent } from 'react';

type Relationship = 'Single' | 'Taken' | 'Complicated';
type Profile = { id: number; username: string; display_name?: string; age: number; gender: string; bio?: string; relationship?: string; avatar_version?: number; email?: string; email_verified?: boolean };
type ApiResult = { user?: Profile; username?: string; email?: string; email_verified?: boolean; error?: { message?: string; code?: string } };
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

async function responseData(response: Response): Promise<ApiResult> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) throw new Error(`Unexpected server response (HTTP ${response.status}).`);
  return await response.json() as ApiResult;
}

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [relationship, setRelationship] = useState<Relationship | ''>('');
  const [email, setEmail] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [verificationCode, setVerificationCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!verificationOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !emailBusy) setVerificationOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [verificationOpen, emailBusy]);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) { window.location.replace('/chat'); return null; }
        const result = await responseData(response);
        if (!response.ok || !result) throw new Error(result?.error?.message ?? 'Could not load your profile.');
        return result.user ?? (result.username ? result as Profile : null);
      })
      .then((user) => {
        if (!active || !user) return;
        setProfile(user);
        setDisplayName(user.display_name?.trim() || user.username);
        setBio(user.bio ?? '');
        setEmail(user.email ?? '');
        setEmailVerified(user.email_verified === true);
        if (user.relationship === 'Single' || user.relationship === 'Taken' || user.relationship === 'Complicated') setRelationship(user.relationship);
        setError('');
      })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load your profile.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!avatarFile) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(avatarFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [avatarFile]);

  function chooseAvatar(file?: File) {
    setError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size >= MAX_AVATAR_BYTES) {
      setError('Choose an image smaller than 2 MB.');
      return;
    }
    setAvatarFile(file);
    setRemoveAvatar(false);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!emailVerified) { setVerificationOpen(true); return; }
    setError('');
    setSaving(true);
    try {
      const detailsResponse = await fetch('/api/v1/me/profile', {
        method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_name: displayName, bio, relationship }),
      });
      const details = await responseData(detailsResponse);
      if (!detailsResponse.ok) throw new Error(details.error?.message ?? 'Could not save your profile details.');

      if (avatarFile) {
        const form = new FormData();
        form.append('avatar', avatarFile);
        const avatarResponse = await fetch('/api/v1/me/avatar', { method: 'POST', credentials: 'same-origin', body: form });
        const avatarResult = await responseData(avatarResponse);
        if (!avatarResponse.ok) throw new Error(avatarResult.error?.message ?? 'Your details were saved, but the photo could not be updated.');
      } else if (removeAvatar) {
        const avatarResponse = await fetch('/api/v1/me/avatar', { method: 'DELETE', credentials: 'same-origin' });
        const avatarResult = await responseData(avatarResponse);
        if (!avatarResponse.ok) throw new Error(avatarResult.error?.message ?? 'Your details were saved, but the photo could not be removed.');
      }
      window.location.assign('/chat?profile_updated=1');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  async function sendVerificationCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setEmailBusy(true);
    try {
      const response = await fetch('/api/v1/me/email-verification', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const result = await responseData(response);
      if (!response.ok) throw new Error(result.error?.message ?? 'Could not send the verification code.');
      if (result.email_verified) {
        setEmailVerified(true);
        setVerificationOpen(false);
        setProfile(current => current ? { ...current, email: result.email ?? email, email_verified: true } : current);
        return;
      }
      setEmail(result.email ?? email);
      setEmailVerified(false);
      setProfile(current => current ? { ...current, email: result.email ?? email, email_verified: false } : current);
      setCodeSent(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send the verification code.');
    } finally { setEmailBusy(false); }
  }

  async function confirmVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setEmailBusy(true);
    try {
      const response = await fetch('/api/v1/me/email-verification/confirm', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: verificationCode }),
      });
      const result = await responseData(response);
      if (!response.ok) throw new Error(result.error?.message ?? 'Could not verify this email address.');
      setEmail(result.email ?? email);
      setEmailVerified(true);
      setProfile(current => current ? { ...current, email: result.email ?? email, email_verified: true } : current);
      setVerificationOpen(false);
      setCodeSent(false);
      setVerificationCode('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not verify this email address.');
    } finally { setEmailBusy(false); }
  }

  const currentAvatar = profile?.avatar_version ? `/api/v1/users/${profile.id}/avatar?v=${profile.avatar_version}` : '';
  const avatarSource = previewUrl || (removeAvatar ? '' : currentAvatar);

  return <main className="profile-page">
    <header className="profile-page-header">
      <a className="profile-page-brand" href="/chat"><span className="profile-page-brand-mark">SC</span><strong>StrangerChat</strong></a>
      <a className="profile-back-link" href="/chat"><span aria-hidden="true">←</span> Back to chat</a>
    </header>
    <div className="profile-page-content">
      <div className="profile-page-heading"><span className="eyebrow">YOUR ACCOUNT</span><h1>Your profile</h1><p>Share a little about yourself with people you meet.</p></div>
      {loading ? <section className="profile-page-card profile-page-loading" role="status"><span className="profile-page-spinner" /><span>Loading your profile…</span></section> : profile ? <form className="profile-page-card" onSubmit={saveProfile}>
        <section className="profile-email-section" aria-labelledby="email-status-title"><div><h2 id="email-status-title">Email verification</h2><p>{emailVerified ? <>Verified as <strong>{email}</strong></> : email ? <>{email} · Not verified</> : 'Verify an email to unlock profile editing.'}</p></div><span className={`email-status-pill${emailVerified ? ' email-status-verified' : ''}`}>{emailVerified ? 'Verified' : 'Not verified'}</span><button className="profile-secondary-button" type="button" onClick={() => { setError(''); setVerificationOpen(true); }}>{emailVerified ? 'Change email' : 'Verify email'}</button></section>
        <div className="profile-form-divider" />
        <div className="profile-edit-area">
          <section className="profile-photo-section" aria-labelledby="photo-title">
            <div className="profile-photo-preview">{avatarSource ? <img src={avatarSource} alt="Profile preview" /> : <span aria-hidden="true">{(displayName || profile.username).slice(0, 1).toUpperCase()}</span>}</div>
            <div className="profile-photo-copy"><h2 id="photo-title">Profile photo</h2><p>Use a JPEG, PNG, or WebP image under 2 MB.</p><div className="profile-photo-actions"><label className={`profile-secondary-button${!emailVerified ? ' profile-button-disabled' : ''}`} htmlFor="profile-avatar">Choose image<input id="profile-avatar" type="file" accept="image/jpeg,image/png,image/webp" disabled={!emailVerified} onChange={(event) => { chooseAvatar(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>{(profile.avatar_version || avatarFile) && <button type="button" className="profile-text-button" disabled={!emailVerified} onClick={() => { setAvatarFile(null); setRemoveAvatar(true); }}>Remove photo</button>}</div></div>
          </section>
          <div className="profile-form-divider" />
          <label className="profile-field-label" htmlFor="display-name">Display name</label>
          <input className="profile-text-field" id="display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={40} autoComplete="name" required disabled={!emailVerified} />
          <label className="profile-field-label" htmlFor="profile-bio">Bio <span>Optional</span></label>
          <textarea className="profile-text-field profile-bio-field" id="profile-bio" value={bio} onChange={(event) => setBio(event.target.value)} maxLength={180} rows={4} placeholder="A few words about you" disabled={!emailVerified} />
          <fieldset className="relationship-field"><legend className="profile-field-label">Relationship status</legend><div className="relationship-options">{(['Single', 'Taken', 'Complicated'] as const).map((value) => <label key={value} className={relationship === value ? 'relationship-selected' : ''}><input type="radio" name="relationship" value={value} checked={relationship === value} onChange={() => setRelationship(value)} required disabled={!emailVerified} /><span>{value}</span></label>)}</div></fieldset>
          <section className="profile-locked-section" aria-labelledby="account-details-title"><h2 id="account-details-title">Account details</h2><p>These are fixed when your account is created.</p><div className="profile-locked-grid"><div><span>Username</span><strong>{profile.username}</strong></div><div><span>Age</span><strong>{profile.age}</strong></div><div><span>Gender</span><strong>{profile.gender}</strong></div></div></section>
          {!emailVerified && <button className="profile-edit-lock" type="button" onClick={() => { setError(''); setVerificationOpen(true); }} aria-label="Verify your email to unlock profile editing"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/><path d="M12 14v3"/></svg><span>Verify your email to unlock profile edits</span></button>}
        </div>
        {error && <p className="profile-page-error" role="alert">{error}</p>}
        <div className="profile-form-actions"><a href="/chat">Cancel</a><button className="primary-button" type="submit" disabled={saving || (emailVerified && !relationship)}>{saving ? 'Saving…' : emailVerified ? 'Save profile' : 'Verify email'}</button></div>
      </form> : <section className="profile-page-card profile-page-error-state"><h2>Profile unavailable</h2><p>{error || 'We could not load your account.'}</p><a className="primary-button" href="/chat">Return to chat</a></section>}
      <p className="profile-page-footnote">Your username, age, and gender stay locked to protect your account identity.</p>
    </div>
    {verificationOpen && <div className="modal-backdrop profile-verification-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !emailBusy) setVerificationOpen(false); }}><section className="modal-card profile-verification-modal" role="dialog" aria-modal="true" aria-labelledby="verification-title"><button className="modal-close icon-button" type="button" aria-label="Close email verification" disabled={emailBusy} onClick={() => setVerificationOpen(false)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button><span className="profile-verification-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg></span><span className="eyebrow">ACCOUNT SECURITY</span><h2 id="verification-title">{codeSent ? 'Check your inbox' : 'Verify your email'}</h2><p>{codeSent ? `Enter the eight-digit code sent to ${email}. It expires in 10 minutes.` : 'We’ll send a one-time code so only you can change this profile.'}</p>{codeSent ? <form onSubmit={confirmVerification}><label className="profile-field-label" htmlFor="verification-code">Verification code</label><input autoFocus className="profile-text-field verification-code-field" id="verification-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} value={verificationCode} onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 8))} required /><div className="profile-form-actions"><button className="profile-text-button" type="button" disabled={emailBusy} onClick={() => { setCodeSent(false); setVerificationCode(''); }}>Change email</button><button className="primary-button" type="submit" disabled={emailBusy || verificationCode.length !== 8}>{emailBusy ? 'Verifying…' : 'Verify email'}</button></div></form> : <form onSubmit={sendVerificationCode}><label className="profile-field-label" htmlFor="verification-email">Email address</label><input autoFocus className="profile-text-field" id="verification-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required /><div className="profile-form-actions"><button className="profile-text-button" type="button" disabled={emailBusy} onClick={() => setVerificationOpen(false)}>Cancel</button><button className="primary-button" type="submit" disabled={emailBusy}>{emailBusy ? 'Sending…' : 'Send code'}</button></div></form>}{error && <p className="profile-page-error" role="alert">{error}</p>}<p className="profile-page-footnote">We use this email only to verify your profile ownership.</p></section></div>}
  </main>;
}
