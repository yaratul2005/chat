import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const divisions = JSON.parse(await readFile(resolve(root, 'src/data/bangladesh-districts.json'), 'utf8'));
const districts = divisions.flatMap(({ districts: items }) => items);
if (divisions.length !== 8 || districts.length !== 64) {
  throw new Error(`Expected 8 divisions and 64 districts; found ${divisions.length} and ${districts.length}.`);
}

const directory = divisions.map(({ division, districts: items }) => `
          <section class="bd-division" aria-labelledby="division-${slug(division)}">
            <h3 id="division-${slug(division)}">${escapeHtml(division)} Division <span>${items.length} districts</span></h3>
            <ul>${items.map(([english, bangla]) => `<li><span>${escapeHtml(english)}</span><span lang="bn">${escapeHtml(bangla)}</span></li>`).join('')}</ul>
          </section>`).join('\n');

const template = await readFile(resolve(root, 'bangladesh.template.html'), 'utf8');
if (!template.includes('<!-- DISTRICT_DIRECTORY -->')) throw new Error('District directory placeholder is missing.');
await writeFile(resolve(root, 'bangladesh.html'), template.replace('<!-- DISTRICT_DIRECTORY -->', directory), 'utf8');

function slug(value) { return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function escapeHtml(value) { return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'); }
