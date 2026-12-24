/** The service worker can only serve offline what its lists name, so the lists must match reality. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(root + path, 'utf8');

const walk = (dir) => readdirSync(root + dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));

const onDisk = [
  'index.html', 'offline.html', 'manifest.webmanifest',
  ...walk('css').filter((f) => f.endsWith('.css')),
  ...walk('js').filter((f) => f.endsWith('.js')),
  ...walk('assets').filter((f) => /\.(png|svg|woff2|bin)$/.test(f)),
].sort();

const LIST = /const PRECACHE = \[\n([\s\S]*?)\];/;

if (process.env.UPDATE_PRECACHE) {
  const body = onDisk.map((f) => `  '${f}',\n`).join('');
  writeFileSync(`${root}sw.js`, read('sw.js').replace(LIST, `const PRECACHE = [\n${body}];`));
}

const sw = read('sw.js');
const listed = [...sw.match(LIST)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('every shell file is precached', () => {
  const missing = onDisk.filter((f) => !listed.includes(f));
  assert.deepEqual(missing, [], 'Add these to PRECACHE in sw.js (UPDATE_PRECACHE=1 node --test tests/core/sw-precache.test.js)');
});

test('nothing listed is absent or repeated', () => {
  assert.deepEqual(listed.filter((f) => !existsSync(root + f)), []);
  assert.equal(new Set(listed).size, listed.length);
});

test('vendor URLs match js/vendor.js', () => {
  const vendor = read('js/vendor.js');
  const direct = [...vendor.matchAll(/from '(https:\/\/[^']+)'/g)].map((m) => m[1]);
  const pdf = `https://cdn.jsdelivr.net/npm/${vendor.match(/pdfjs-dist@[\d.]+\/build\//)[0]}`;
  const inWorker = [...sw.match(/const VENDOR = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(inWorker.sort(), [...direct, `${pdf}pdf.min.mjs`, `${pdf}pdf.worker.min.mjs`].sort());
});

test('every stylesheet is linked from index.html', () => {
  const html = read('index.html');
  assert.deepEqual(onDisk.filter((f) => f.endsWith('.css') && !html.includes(`href="${f}"`)), []);
});
