import { useEffect, useRef, useState, type FormEvent } from 'react';
import { profileAvatarCount, profileAvatarUrl, resolveProfileAvatarId } from './profileAvatars';

type Relationship = 'Single' | 'Taken' | 'Complicated';
type Profile = { id: number; username: string; display_name?: string; age: number; gender: string; country?: string; bio?: string; relationship?: string; avatar_version?: number; avatar_id?: number | null; email?: string; google_linked?: boolean; google_verified?: boolean; online?: boolean };
type ApiResult = { user?: Profile; username?: string; email?: string; google_linked?: boolean; authorization_url?: string; error?: { message?: string; code?: string } };
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

function ProfileBackLink() {
  return <a className="profile-back-link" href="/chat">
    <span className="profile-back-link-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M14.75 5.5 9.5 12l5.25 6.5M10 12h10.5" />
      </svg>
    </span>
    <span>Back to chat</span>
  </a>;
}

async function responseData<T = ApiResult>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) throw new Error(`Unexpected server response (HTTP ${response.status}).`);
  return await response.json() as T;
}

function uploadAvatar(file: File, onProgress: (progress: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('avatar', file);
    const request = new XMLHttpRequest();
    request.open('POST', '/api/v1/me/avatar');
    request.withCredentials = true;
    request.timeout = 60000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    request.onload = () => {
      let result: ApiResult;
      try {
        result = JSON.parse(request.responseText) as ApiResult;
      } catch {
        reject(new Error(`Unexpected server response (HTTP ${request.status}).`));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(result.error?.message ?? 'The photo could not be uploaded.'));
        return;
      }
      onProgress(100);
      resolve();
    };
    request.onerror = () => reject(new Error('The photo upload was interrupted by a network error.'));
    request.ontimeout = () => reject(new Error('The photo upload timed out. Check your connection and try again.'));
    request.onabort = () => reject(new Error('The photo upload was cancelled.'));
    request.send(form);
  });
}

function OwnProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [relationship, setRelationship] = useState<Relationship | ''>('');
  const [email, setEmail] = useState('');
  const [googleLinked, setGoogleLinked] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [oauthMessage, setOauthMessage] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [selectedAvatarId, setSelectedAvatarId] = useState(0);
  const [usePresetAvatar, setUsePresetAvatar] = useState(true);
  const [previewUrl, setPreviewUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState('');
  const profileFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!verificationOpen && !uploadError) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setVerificationOpen(false);
        setUploadError('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [verificationOpen, uploadError]);

  useEffect(() => {
    const outcome = new URLSearchParams(window.location.search).get('google');
    const messages: Record<string, string> = {
      linked: 'Google account connected. Profile editing is now unlocked.',
      not_configured: 'Google sign-in is not configured yet. Please try again later.',
      session_expired: 'Your chat session expired. Return to chat and reconnect your profile.',
      state_invalid: 'Google sign-in could not be verified. Please try again.',
      cancelled: 'Google sign-in was cancelled.',
      email_unverified: 'Choose a Google account with a verified email address.',
      identity_in_use: 'This Google account is already connected to another active profile.',
      identity_already_linked: 'A different Google account is already connected to this profile.',
      oauth_failed: 'Google sign-in could not be completed. Please try again.',
      try_again: 'Please wait a moment and try Google sign-in again.',
    };
    if (outcome && messages[outcome]) {
      setOauthMessage(messages[outcome]);
      if (outcome === 'linked') setGoogleLinked(true);
      else setVerificationOpen(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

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
        setGoogleLinked(user.google_linked === true);
        setSelectedAvatarId(resolveProfileAvatarId(user.id, user.avatar_id));
        setUsePresetAvatar(!user.avatar_version);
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
    setUsePresetAvatar(false);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    const savedAvatarId = resolveProfileAvatarId(profile.id, profile.avatar_id);
    const avatarChoiceChanged = usePresetAvatar
      ? Boolean(profile.avatar_version) || selectedAvatarId !== savedAvatarId
      : Boolean(avatarFile);
    if (!googleLinked && !avatarChoiceChanged) { setVerificationOpen(true); return; }
    setError('');
    setSaving(true);
    try {
      if (googleLinked) {
        const detailsResponse = await fetch('/api/v1/me/profile', {
          method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ display_name: displayName, bio, relationship }),
        });
        const details = await responseData(detailsResponse);
        if (!detailsResponse.ok) throw new Error(details.error?.message ?? 'Could not save your profile details.');
      }

      if (usePresetAvatar && avatarChoiceChanged) {
        const avatarResponse = await fetch('/api/v1/me/avatar-preset', {
          method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ avatar_id: selectedAvatarId }),
        });
        const avatarResult = await responseData(avatarResponse);
        if (!avatarResponse.ok) throw new Error(avatarResult.error?.message ?? 'Your avatar could not be updated.');
      } else if (avatarFile) {
        setUploadProgress(0);
        try {
          await uploadAvatar(avatarFile, setUploadProgress);
        } catch (reason) {
          setUploadError(reason instanceof Error ? reason.message : 'The photo could not be uploaded.');
          return;
        }
      }
      window.location.assign('/chat?profile_updated=1');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  }

  async function beginGoogleOAuth() {
    setOauthMessage('');
    setGoogleBusy(true);
    try {
      const response = await fetch('/api/v1/auth/google/start', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
      const result = await responseData(response);
      if (!response.ok) throw new Error(result.error?.message ?? 'Could not start Google sign-in.');
      if (!result.authorization_url || new URL(result.authorization_url).origin !== 'https://accounts.google.com') {
        throw new Error('Google sign-in returned an invalid authorization address.');
      }
      window.location.assign(result.authorization_url);
    } catch (reason) {
      setOauthMessage(reason instanceof Error ? reason.message : 'Could not start Google sign-in.');
      setGoogleBusy(false);
    }
  }

  const currentAvatar = profile?.avatar_version ? `/api/v1/users/${profile.id}/avatar?v=${profile.avatar_version}` : '';
  const savedAvatarId = profile ? resolveProfileAvatarId(profile.id, profile.avatar_id) : 0;
  const avatarChoiceChanged = profile && (usePresetAvatar
    ? Boolean(profile.avatar_version) || selectedAvatarId !== savedAvatarId
    : Boolean(avatarFile));
  const avatarSource = usePresetAvatar ? profileAvatarUrl(selectedAvatarId) : previewUrl || currentAvatar;

  return <main className="profile-page">
    <header className="profile-page-header">
      <a className="profile-page-brand" href="/chat"><span className="profile-page-brand-mark">SC</span><strong>StrangerChat</strong></a>
      <ProfileBackLink />
    </header>
    <div className="profile-page-content">
      <div className="profile-page-heading"><span className="eyebrow">YOUR ACCOUNT</span><h1>Your profile</h1><p>Connect Google to share your public profile with signed-in users. Your email remains private.</p></div>
      {loading ? <section className="profile-page-card profile-page-loading" role="status"><span className="profile-page-spinner" /><span>Loading your profile…</span></section> : profile ? <form ref={profileFormRef} className="profile-page-card" onSubmit={saveProfile}>
        <section className="profile-email-section" aria-labelledby="email-status-title"><div><h2 id="email-status-title">Google account</h2><p>{googleLinked ? <>Connected as <strong>{email}</strong></> : 'Connect Google to edit your name, bio, relationship status, and upload a custom photo.'}</p></div><span className={`email-status-pill${googleLinked ? ' email-status-verified' : ''}`}>{googleLinked ? 'Connected' : 'Not connected'}</span><button className="profile-secondary-button" type="button" disabled={googleLinked} onClick={() => { setError(''); setOauthMessage(''); setVerificationOpen(true); }}>{googleLinked ? 'Google connected' : <><img className="google-button-icon" src="/google.svg" alt="" />Connect Google</>}</button></section>
        <div className="profile-form-divider" />
        <section className="profile-avatar-selection" aria-labelledby="avatar-picker-title">
          <div className="profile-avatar-selection-copy"><h2 id="avatar-picker-title">Choose your avatar</h2><p>Your avatar is randomly selected when you join. Pick a different one whenever you like.</p></div>
          {!usePresetAvatar && <p className="profile-avatar-mode-note">Your custom photo is active. Choose an avatar below to switch back.</p>}
          <div className="profile-avatar-grid" role="group" aria-label="Available profile avatars">
            {Array.from({ length: profileAvatarCount }, (_, avatarId) => {
              const imageUrl = profileAvatarUrl(avatarId);
              return imageUrl ? <button key={avatarId} className={`profile-avatar-choice${usePresetAvatar && selectedAvatarId === avatarId ? ' profile-avatar-choice-selected' : ''}`} type="button" aria-label={`Choose avatar ${avatarId + 1}`} aria-pressed={usePresetAvatar && selectedAvatarId === avatarId} disabled={saving} onClick={() => { setSelectedAvatarId(avatarId); setUsePresetAvatar(true); setAvatarFile(null); }}>
                <img src={imageUrl} alt="" loading="lazy" decoding="async" />
              </button> : null;
            })}
          </div>
        </section>
        <div className="profile-form-divider" />
        <div className="profile-edit-area">
          <section className="profile-photo-section" aria-labelledby="photo-title">
            <div className="profile-photo-preview">{avatarSource ? <img src={avatarSource} alt="Profile preview" /> : <span aria-hidden="true">{(displayName || profile.username).slice(0, 1).toUpperCase()}</span>}{uploadProgress !== null && <div className="profile-upload-progress" role="progressbar" aria-label="Profile photo upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress}><svg viewBox="0 0 42 42" aria-hidden="true"><circle className="profile-upload-track" cx="21" cy="21" r="17" /><circle className="profile-upload-value" cx="21" cy="21" r="17" strokeDasharray="107" strokeDashoffset={107 - (107 * uploadProgress) / 100} /></svg><span>{uploadProgress}%</span></div>}</div>
            <div className="profile-photo-copy"><h2 id="photo-title">Custom photo</h2><p>Google-connected accounts can upload a JPEG, PNG, or WebP image under 2 MB.</p><div className="profile-photo-actions"><label className={`profile-secondary-button${!googleLinked ? ' profile-button-disabled' : ''}`} htmlFor="profile-avatar">Choose image<input id="profile-avatar" type="file" accept="image/jpeg,image/png,image/webp" disabled={!googleLinked} onChange={(event) => { chooseAvatar(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>{(profile.avatar_version || avatarFile) && <button type="button" className="profile-text-button" disabled={!googleLinked || saving} onClick={() => { setAvatarFile(null); setUsePresetAvatar(true); }}>Use selected avatar</button>}</div></div>
          </section>
          <div className="profile-form-divider" />
          <label className="profile-field-label" htmlFor="display-name">Display name</label>
          <input className="profile-text-field" id="display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={40} autoComplete="name" required disabled={!googleLinked} />
          <label className="profile-field-label" htmlFor="profile-bio">Bio <span>Optional</span></label>
          <textarea className="profile-text-field profile-bio-field" id="profile-bio" value={bio} onChange={(event) => setBio(event.target.value)} maxLength={180} rows={4} placeholder="A few words about you" disabled={!googleLinked} />
          <fieldset className="relationship-field"><legend className="profile-field-label">Relationship status</legend><div className="relationship-options">{(['Single', 'Taken', 'Complicated'] as const).map((value) => <label key={value} className={relationship === value ? 'relationship-selected' : ''}><input type="radio" name="relationship" value={value} checked={relationship === value} onChange={() => setRelationship(value)} required disabled={!googleLinked} /><span>{value}</span></label>)}</div></fieldset>
          <section className="profile-locked-section" aria-labelledby="account-details-title"><h2 id="account-details-title">Account details</h2><p>These are fixed when your account is created.</p><div className="profile-locked-grid"><div><span>Username</span><strong>{profile.username}</strong></div><div><span>Age</span><strong>{profile.age}</strong></div><div><span>Gender</span><strong>{profile.gender}</strong></div></div></section>
          {!googleLinked && <button className="profile-edit-lock" type="button" onClick={() => { setError(''); setOauthMessage(''); setVerificationOpen(true); }} aria-label="Connect Google to unlock profile editing"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/><path d="M12 14v3"/></svg><span>Connect Google to unlock profile edits</span></button>}
        </div>
        {error && <p className="profile-page-error" role="alert">{error}</p>}
        {oauthMessage && <p className={`profile-page-${googleLinked ? 'success' : 'error'}`} role="status">{oauthMessage}</p>}
        <div className="profile-form-actions"><a href="/chat">Cancel</a><button className="primary-button" type="submit" disabled={saving || (googleLinked && !relationship)}>{saving ? uploadProgress === null ? 'Saving…' : `Uploading ${uploadProgress}%` : googleLinked ? 'Save profile' : avatarChoiceChanged ? 'Save avatar' : 'Connect Google'}</button></div>
      </form> : <section className="profile-page-card profile-page-error-state"><h2>Profile unavailable</h2><p>{error || 'We could not load your account.'}</p><a className="primary-button" href="/chat">Return to chat</a></section>}
      <p className="profile-page-footnote">Your selected avatar appears in chat. Your username, age, and gender stay fixed. Connecting Google makes your display name, custom photo, bio, and relationship status available on your public profile.</p>
    </div>
    {verificationOpen && <div className="modal-backdrop profile-verification-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !googleBusy) setVerificationOpen(false); }}><section className="modal-card profile-verification-modal" role="dialog" aria-modal="true" aria-labelledby="verification-title"><button className="modal-close icon-button" type="button" aria-label="Close Google connection" disabled={googleBusy} onClick={() => setVerificationOpen(false)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button><span className="profile-verification-icon google-icon"><img src="/google.svg" alt="" /></span><span className="eyebrow">ACCOUNT SECURITY</span><h2 id="verification-title">Connect your Google account</h2><p>Use a Google account with a verified email to unlock profile edits. StrangerChat receives your Google account ID and email address only; it does not get access to Gmail or Drive.</p>{oauthMessage && <p className="profile-page-error" role="alert">{oauthMessage}</p>}<div className="profile-form-actions"><button className="profile-text-button" type="button" disabled={googleBusy} onClick={() => setVerificationOpen(false)}>Cancel</button><button className="primary-button google-continue-button" type="button" disabled={googleBusy} onClick={beginGoogleOAuth}><img src="/google.svg" alt="" />{googleBusy ? 'Connecting…' : 'Continue with Google'}</button></div><p className="profile-page-footnote">Connecting Google verifies this profile. It does not restore an anonymous chat session if that session expires.</p></section></div>}
    {uploadError && <div className="modal-backdrop profile-upload-error-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setUploadError(''); }}><section className="modal-card profile-upload-error-modal" role="alertdialog" aria-modal="true" aria-labelledby="upload-error-title" aria-describedby="upload-error-description"><button className="modal-close icon-button" type="button" aria-label="Close upload error" onClick={() => setUploadError('')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button><span className="eyebrow">PHOTO NOT UPDATED</span><h2 id="upload-error-title">Upload didn’t finish</h2><p id="upload-error-description">{uploadError} Your other profile details were saved. Your selected photo is still available to retry.</p><div className="profile-form-actions"><button className="secondary-button" type="button" onClick={() => setUploadError('')}>Close</button><button className="primary-button" type="button" onClick={() => { setUploadError(''); profileFormRef.current?.requestSubmit(); }}>Retry upload</button></div></section></div>}
  </main>;
}

function PublicProfilePage({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!/^\d+$/.test(userId)) {
      setError('That profile link is invalid.');
      setLoading(false);
      return () => { active = false; };
    }
    fetch(`/api/v1/users/${encodeURIComponent(userId)}/profile`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        const result = await responseData<Profile & { error?: { message?: string } }>(response);
        if (!response.ok) throw new Error(result.error?.message ?? 'That profile is unavailable.');
        return result;
      })
      .then((result) => {
        if (active) setProfile(result);
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : 'That profile is unavailable.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  const country = profile?.country && profile.country !== 'ZZ' ? profile.country : '';
  const avatar = profile?.avatar_version ? `/api/v1/users/${profile.id}/avatar?v=${profile.avatar_version}` : profile ? profileAvatarUrl(resolveProfileAvatarId(profile.id, profile.avatar_id)) : '';

  return <main className="profile-page">
    <header className="profile-page-header">
      <a className="profile-page-brand" href="/chat"><span className="profile-page-brand-mark">SC</span><strong>StrangerChat</strong></a>
      <ProfileBackLink />
    </header>
    <div className="profile-page-content">
      <div className="profile-page-heading"><span className="eyebrow">COMMUNITY PROFILE</span><h1>About this person</h1><p>Profile details shared with the StrangerChat community.</p></div>
      {loading ? <section className="profile-page-card profile-page-loading" role="status"><span className="profile-page-spinner" /><span>Loading profile…</span></section>
        : error || !profile ? <section className="profile-page-card profile-page-error-state"><h2>Profile unavailable</h2><p>{error || 'That profile could not be found.'}</p><a className="primary-button" href="/chat">Return to chat</a></section>
          : <article className="profile-page-card public-profile-card">
            <header className="public-profile-header">
              <div className="public-profile-avatar">{avatar ? <img src={avatar} alt={`${profile.display_name?.trim() || profile.username}'s profile`} /> : <span aria-hidden="true">{(profile.display_name?.trim() || profile.username).slice(0, 1).toUpperCase()}</span>}</div>
              <div className="public-profile-title"><span className="email-status-pill email-status-verified">Google verified</span><h2>{profile.display_name?.trim() || profile.username}</h2><p>@{profile.username}</p></div>
            </header>
            {profile.bio?.trim() && <section className="public-profile-bio"><h3>About</h3><p>{profile.bio}</p></section>}
            <dl className="public-profile-details">
              <div><dt>Age</dt><dd>{profile.age}</dd></div>
              <div><dt>Gender</dt><dd>{profile.gender}</dd></div>
              {country && <div><dt>Country</dt><dd>{country}</dd></div>}
              {profile.relationship && <div><dt>Relationship</dt><dd>{profile.relationship}</dd></div>}
            </dl>
            <p className="profile-page-footnote public-profile-privacy">This profile is visible because its owner connected a verified Google account. Their email address is never shown here.</p>
          </article>}
    </div>
  </main>;
}

export default function ProfilePage() {
  const userId = new URLSearchParams(window.location.search).get('user');
  return userId === null ? <OwnProfilePage /> : <PublicProfilePage userId={userId} />;
}
