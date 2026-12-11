import { useEffect, useState, type FormEvent } from 'react';

type Relationship = 'Single' | 'Taken' | 'Complicated';
type Profile = { id: number; username: string; display_name?: string; age: number; gender: string; bio?: string; relationship?: string; avatar_version?: number };
type ApiResult = { user?: Profile; username?: string; error?: { message?: string } };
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
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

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
        <section className="profile-photo-section" aria-labelledby="photo-title">
          <div className="profile-photo-preview">{avatarSource ? <img src={avatarSource} alt="Profile preview" /> : <span aria-hidden="true">{(displayName || profile.username).slice(0, 1).toUpperCase()}</span>}</div>
          <div className="profile-photo-copy"><h2 id="photo-title">Profile photo</h2><p>Use a JPEG, PNG, or WebP image under 2 MB.</p><div className="profile-photo-actions"><label className="profile-secondary-button" htmlFor="profile-avatar">Choose image<input id="profile-avatar" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { chooseAvatar(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>{(profile.avatar_version || avatarFile) && <button type="button" className="profile-text-button" onClick={() => { setAvatarFile(null); setRemoveAvatar(true); }}>Remove photo</button>}</div></div>
        </section>
        <div className="profile-form-divider" />
        <label className="profile-field-label" htmlFor="display-name">Display name</label>
        <input className="profile-text-field" id="display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={40} autoComplete="name" required />
        <label className="profile-field-label" htmlFor="profile-bio">Bio <span>Optional</span></label>
        <textarea className="profile-text-field profile-bio-field" id="profile-bio" value={bio} onChange={(event) => setBio(event.target.value)} maxLength={180} rows={4} placeholder="A few words about you" />
        <fieldset className="relationship-field"><legend className="profile-field-label">Relationship status</legend><div className="relationship-options">{(['Single', 'Taken', 'Complicated'] as const).map((value) => <label key={value} className={relationship === value ? 'relationship-selected' : ''}><input type="radio" name="relationship" value={value} checked={relationship === value} onChange={() => setRelationship(value)} required /><span>{value}</span></label>)}</div></fieldset>
        <section className="profile-locked-section" aria-labelledby="account-details-title"><h2 id="account-details-title">Account details</h2><p>These are fixed when your account is created.</p><div className="profile-locked-grid"><div><span>Username</span><strong>{profile.username}</strong></div><div><span>Age</span><strong>{profile.age}</strong></div><div><span>Gender</span><strong>{profile.gender}</strong></div></div></section>
        {error && <p className="profile-page-error" role="alert">{error}</p>}
        <div className="profile-form-actions"><a href="/chat">Cancel</a><button className="primary-button" type="submit" disabled={saving || !relationship}>{saving ? 'Saving…' : 'Save profile'}</button></div>
      </form> : <section className="profile-page-card profile-page-error-state"><h2>Profile unavailable</h2><p>{error || 'We could not load your account.'}</p><a className="primary-button" href="/chat">Return to chat</a></section>}
      <p className="profile-page-footnote">Your username, age, and gender stay locked to protect your account identity.</p>
    </div>
  </main>;
}
