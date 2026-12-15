import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendRoot = fileURLToPath(new URL('../', import.meta.url));
const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const catalogPath = resolve(repositoryRoot, 'shared', 'profile-avatar-catalog.json');
const avatarDirectory = resolve(frontendRoot, 'public', 'profile', 'Userpics', 'SVG', 'Circle');
const avatarFiles = JSON.parse(readFileSync(catalogPath, 'utf8'));

if (!Array.isArray(avatarFiles) || avatarFiles.length === 0 || !avatarFiles.every((file) => typeof file === 'string')) {
  throw new Error('The shared profile avatar catalog is invalid.');
}

const missingFiles = avatarFiles.filter((file) => !existsSync(resolve(avatarDirectory, file)));

if (missingFiles.length > 0) {
  throw new Error(
    `Missing ${missingFiles.length} licensed profile avatar SVG(s) in ${avatarDirectory}. ` +
    'Copy the files listed in shared/profile-avatar-catalog.json into that folder before building.',
  );
}

console.log(`Verified ${avatarFiles.length} profile avatar SVGs.`);
