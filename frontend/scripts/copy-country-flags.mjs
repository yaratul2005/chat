import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flagSource = resolve(root, 'node_modules/circle-flags/flags');
const flagDestination = resolve(root, 'public/country-flags');
const licenseDestination = resolve(root, 'public/licenses');
const files = (await readdir(flagSource)).filter((file) => file.endsWith('.svg'));

if (files.length === 0) throw new Error('No country flag SVGs were found in circle-flags.');

await mkdir(flagDestination, { recursive: true });
await mkdir(licenseDestination, { recursive: true });
for (const file of files) {
  await copyFile(resolve(flagSource, file), resolve(flagDestination, file));
}
await copyFile(resolve(root, 'node_modules/circle-flags/LICENSE.md'), resolve(licenseDestination, 'circle-flags-MIT.md'));
await copyFile(resolve(root, 'node_modules/emoji-picker-react/LICENSE'), resolve(licenseDestination, 'emoji-picker-react-MIT.txt'));
