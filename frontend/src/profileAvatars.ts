import avatarFiles from '../../shared/profile-avatar-catalog.json';

export function resolveProfileAvatarId(userId: number, avatarId?: number | null): number {
  if (typeof avatarId === 'number' && Number.isInteger(avatarId) && avatarId >= 0 && avatarId < avatarFiles.length) return avatarId;
  return avatarFiles.length ? userId % avatarFiles.length : 0;
}

export function profileAvatarUrl(avatarId: number): string | undefined {
  const file = avatarFiles[avatarId];
  return file ? `/profile/Userpics/SVG/Circle/${encodeURIComponent(file)}` : undefined;
}

export const profileAvatarCount = avatarFiles.length;
