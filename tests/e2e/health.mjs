/**
 * Hevy and Google Health, end to end: the health-sync function served locally against stand-in providers,
 * driven from Settings in a real browser.
 *
 *   PLAYWRIGHT_PATH=/path/to/node_modules SUPABASE_BIN=/path/to/supabase node tests/e2e/health.mjs
 *
 * Needs `supabase start`. It serves the functions itself, which replaces the stack's own functions container;
 * run `supabase stop && supabase start` (or `supabase functions serve`) afterwards to have functions again.
 * ONLY=text runs the matching checks. SHOTS=folder saves pictures.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exercisePoint, hevyFixture, sleepPoint } from '../db/health-fixtures.js';
import { mockProviders } from './health-mock.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BIN = process.env.SUPABASE_BIN ?? 'supabase';
const { chromium } = createRequire(import.meta.url)(join(process.env.PLAYWRIGHT_PATH ?? join(ROOT, 'node_modules'), 'playwright'));
const cli = execFileSync(BIN, ['status', '-o', 'json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const { API_URL, SECRET_KEY, PUBLISHABLE_KEY, ANON_KEY } = JSON.parse(cli.slice(cli.indexOf('{'), cli.lastIndexOf('}') + 1));
assert.match(API_URL, /127\.0\.0\.1|localhost/, 'this test only runs against a local stack');
const FUNCTION = `${API_URL}/functions/v1/health-sync`;
const PHONE = { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1440, height: 900 } };
const wait = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

async function admin(path, init = {}) {
  const response = await fetch(API_URL + path, { ...init, headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', ...init.headers } });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
const inDb = (table, user, query = '&deleted_at=is.null') => admin(`/rest/v1/${table}?user_id=eq.${user.id}&select=*${query}`);

// Times relative to now, on mornings and afternoons that fall on the same day in New York and UTC.
const DAY = 86400000;
const day = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + n * DAY));
const at = (n, time) => `${day(n)}T${time}:00Z`;
const civil = (n) => { const [year, month, date] = day(n).split('-').map(Number); return { year, month, day: date }; };
const gym = (n, over = {}) => hevyFixture({ id: randomUUID(), start_time: at(n, '15:00'), end_time: at(n, '16:05'), updated_at: at(n, '16:10'), created_at: at(n, '16:10'), ...over });
const exercise = (id, n, from, to, over = {}) => {
  const point = exercisePoint({ id });
  Object.assign(point.exercise, { interval: { startTime: at(n, from), startUtcOffset: '-18000s', endTime: at(n, to), endUtcOffset: '-18000s' }, updateTime: at(n, to), activeDuration: undefined, ...over });
  return point;
};
const night = (id, n, over = {}) => sleepPoint({ id, start: at(n, '05:00'), end: at(n, '12:30'), ...over });

const mock = await mockProviders();
const temp = await mkdtemp(join(tmpdir(), 'health-e2e-'));
await writeFile(join(temp, 'env'), Object.entries(mock.env).map(([k, v]) => `${k}=${v}\n`).join(''));
const serve = spawn(BIN, ['functions', 'serve', '--env-file', join(temp, 'env')], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
for (const stream of [serve.stdout, serve.stderr]) stream.on('data', (chunk) => { log += chunk; });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const asked = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const path = asked === '/' ? '/index.html' : asked;
  try {
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const APP = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const users = [];
const problems = [];

async function newUser() {
  const password = randomUUID();
  const { id, email } = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `health-${randomUUID()}@example.test`, password, email_confirm: true }) });
  users.push(id);
  const response = await fetch(`${API_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: PUBLISHABLE_KEY ?? ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { id, email, password, jwt: (await response.json()).access_token };
}

/** Call the function as a user, and check that no answer ever holds a secret. */
async function call(user, body, w) {
  const response = await fetch(FUNCTION, { method: 'POST', headers: { Authorization: `Bearer ${user.jwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await response.text();
  for (const secret of w?.secrets ?? []) assert.ok(!text.includes(secret), `a secret came back from ${body.action}`);
  return { status: response.status, ...JSON.parse(text) };
}
/** As the app does: again while there is more. */
async function syncAll(user, w) {
  for (;;) {
    const answer = await call(user, { action: 'sync' }, w);
    assert.equal(answer.status, 200, JSON.stringify(answer));
    if (!answer.more) return answer;
  }
}
/** Connect Google without a browser. @returns {Promise<string>} where the callback led */
async function grant(user, w) {
  const { url } = await call(user, { action: 'google_start', client_id: w.clientId, client_secret: w.clientSecret, return_to: APP }, w);
  const consent = await fetch(url, { redirect: 'manual' });
  return (await fetch(consent.headers.get('location'), { redirect: 'manual' })).headers.get('location');
}

async function open(user, options = DESK, prepare = null) {
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'America/New_York', ...options });
  const page = await context.newPage();
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|WebSocket|CORS/.test(m.text())) problems.push(`console: ${m.text()}`); });
  await prepare?.(page);
  await page.goto(APP);
  await page.evaluate(async ([email, password]) => {
    const { error } = await (await import('./js/db/remote.js')).client().auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, [user.email, user.password]);
  await page.locator('.app-main h1').waitFor({ timeout: 30000 });
  page.repo = (method, ...args) => page.evaluate(async ([m, a]) => (await import('./js/db/repo.js')).repo[m](...a), [method, args]);
  page.go = async (route) => {
    await page.evaluate((r) => { location.hash = `#${r}`; }, route);
    await page.locator(`.view[data-view="${route}"] h1`).first().waitFor();
  };
  page.panel = page.locator('.panel.health');
  page.block = (provider) => page.locator(`.health-item[data-provider="${provider}"]`);
  return page;
}
async function shot(page, name) {
  if (!process.env.SHOTS) return;
  await wait(200);
  await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`), fullPage: true });
}
async function until(what, probe, limit = 15000) {
  for (const end = Date.now() + limit; ;) {
    if (await probe()) return;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await wait(150);
  }
}
const smallTargets = (page) => page.evaluate(() => [...document.querySelectorAll('.health :is(button, a, input, summary)')].filter((el) => el.checkVisibility()).map((el) => {
  const box = el.getBoundingClientRect();
  return `${el.textContent || el.name} ${Math.round(box.width)}x${Math.round(box.height)}`;
}).filter((x) => Number(x.split('x').at(-1)) < 44));

let [passed, failed] = [0, 0];
async function check(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  problems.length = 0;
  mock.faults.length = 0;
  const pages = [];
  try {
    const user = await newUser();
    await fn({ user, start: async (...o) => { const page = await open(user, ...o); pages.push(page); return page; } });
    assert.deepEqual([...problems, ...mock.faults], []);
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(err.stack).split('\n').slice(0, 14).join('\n     ')}\n     ${[...problems, ...mock.faults].join('\n     ')}`);
    if (pages[0]) await shot(pages[0], `failed-${failed}`).catch(() => {});
  }
  for (const page of pages) await page.context().close();
}

try {
  await until('the function answers', async () => (await fetch(`${FUNCTION}/callback`).catch(() => null))?.status === 400, 50000);

  await check('requests are checked', async ({ user }) => {
    const other = await fetch(FUNCTION, { method: 'POST', headers: { Authorization: `Bearer ${PUBLISHABLE_KEY ?? ANON_KEY}` }, body: '{"action":"status"}' });
    assert.equal(other.status, 401);
    assert.equal((await fetch(FUNCTION, { method: 'POST', body: '{"action":"sync"}' })).status, 401);
    const none = await call(user, { action: 'status' });
    assert.deepEqual([none.providers.hevy.status, none.providers.google_health.status, none.redirect_uri], ['none', 'none', `${FUNCTION}/callback`]);
    assert.equal((await call(user, { action: 'connect_hevy', api_key: 'x' })).error.code, 'bad_key');
    const w = mock.add();
    const start = { action: 'google_start', client_id: w.clientId, client_secret: w.clientSecret };
    for (const bad of ['https://evil.example/', 'https://siddarth09.github.io.evil.example/myOS/', 'https://siddarth09.github.io@evil.example/', 'https://siddarth09.github.io/other/', 'javascript:alert(1)', undefined]) {
      assert.equal((await call(user, { ...start, return_to: bad })).error?.code, 'bad_return', String(bad));
    }
    assert.ok((await call(user, { ...start, return_to: 'https://siddarth09.github.io/myOS/' })).url);
    const headers = { apikey: PUBLISHABLE_KEY ?? ANON_KEY, Authorization: `Bearer ${user.jwt}` };
    const direct = await fetch(`${API_URL}/rest/v1/health_connections?select=*`, { headers });
    assert.ok([401, 403, 404].includes(direct.status), `the app can read stored keys: ${direct.status}`);
  });

  await check('Hevy: connect on a phone, import, own edits win, deletions follow', async ({ user, start }) => {
    const w = mock.add({ workouts: Array.from({ length: 23 }, (_, i) => gym(-2 - i * 3)), measurements: [{ date: day(-2), weight_kg: 71.2, chest_cm: 98 }] });
    const page = await start(PHONE);
    await page.go('settings');
    await page.getByText('Connect one or both, and entries arrive by themselves.').waitFor();
    await page.getByText('Set up Hevy').click();
    await page.getByText('Set up Google Health').click();
    assert.equal(await page.locator('.health-uri').textContent(), `${FUNCTION}/callback`);
    assert.deepEqual(await smallTargets(page), []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'settings scroll sideways');
    await shot(page, 'settings-setup-360');
    await page.getByLabel('Hevy API key').fill(randomUUID());
    await page.getByRole('button', { name: 'Connect Hevy' }).click();
    await page.getByText('Hevy did not accept the key.').waitFor();
    await page.getByLabel('Hevy API key').fill(w.hevyKey);
    await page.getByRole('button', { name: 'Connect Hevy' }).click();
    await page.block('hevy').getByText(/Last synced/).waitFor({ timeout: 40000 });
    assert.equal(await page.getByLabel('Hevy API key').inputValue(), '', 'the key is gone from the form');
    await until('23 workouts on the device', async () => (await page.repo('list', 'workouts')).length === 23);
    await shot(page, 'settings-hevy-360');
    await page.go('fitness');
    await page.locator('.row', { hasText: 'Push day' }).first().getByText('Hevy', { exact: true }).waitFor();
    await page.getByRole('button', { name: /exercises?, \d+ sets? in Push day/ }).first().click();
    await page.getByText('Plank: 1:00, 0:45').first().waitFor();
    await shot(page, 'fitness-hevy-360');
    const [body] = await inDb('body_metrics', user);
    assert.deepEqual([body.date, body.weight_kg, body.chest_cm, body.source], [day(-2), 71.2, 98, 'hevy']);

    const before = await inDb('workouts', user, '&order=id');
    const [sample] = before.filter((x) => x.external_id === w.workouts[0].id);
    assert.deepEqual([sample.kind, sample.date, sample.duration_min], ['gym', day(-2), 65]);
    assert.deepEqual((await syncAll(user, w)).changed, false, 'nothing new, nothing written');
    assert.deepEqual(await inDb('workouts', user, '&order=id'), before);

    // One edited and one deleted in the app; Hevy sends both again, unchanged.
    const idOf = (i) => before.find((x) => x.external_id === w.workouts[i].id).id;
    await page.repo('save', 'workouts', { id: idOf(0), notes: 'My words' });
    await page.repo('remove', 'workouts', idOf(1));
    const read = async (i) => (await inDb('workouts', user, `&id=eq.${idOf(i)}`))[0];
    await until('both edits are on the server', async () => (await read(0)).notes === 'My words' && (await read(1)).deleted_at);
    await call(user, { action: 'connect_hevy', api_key: w.hevyKey }, w); // reads everything from the start
    await syncAll(user, w);
    assert.equal((await read(0)).notes, 'My words');
    assert.ok((await read(1)).deleted_at, 'a deleted workout stays deleted');
    // Then Sid changes the first in Hevy, and deletes the third there.
    await wait(1100);
    const change = new Date(Date.now() - 200).toISOString();
    Object.assign(w.workouts[0], { title: 'Push day, corrected', updated_at: change });
    w.deleted.push({ id: w.workouts[2].id, deleted_at: change });
    const gone = idOf(2);
    w.workouts.splice(2, 1);
    await syncAll(user, w);
    assert.match((await read(0)).notes, /^Push day, corrected/);
    assert.ok((await inDb('workouts', user, `&id=eq.${gone}`))[0].deleted_at);
    assert.equal((await inDb('workout_sets', user, `&workout_id=eq.${gone}&deleted_at=is.null`)).length, 0);
  });

  await check('Google: consent, 90 days, one of everything, no copies of Hevy', async ({ user, start }) => {
    const w = mock.add({
      workouts: [gym(-3)],
      exercise: [
        exercise('9001', -3, '15:02', '16:04', { exerciseType: 'STRENGTH_TRAINING', displayName: 'Weights' }), // the same hour as the Hevy workout
        exercise('9002', -4, '15:00', '15:35'), exercise('9003', -40, '15:00', '16:30', { exerciseType: 'HIKING', displayName: 'Hike' }),
        exercise('9004', -5, '15:00', '15:12', { exerciseType: 'WALKING', displayName: 'Walk' }), exercise('9005', -6, '15:00', '16:00', { exerciseType: 'STRENGTH_TRAINING', displayName: 'Weights' }),
        ...Array.from({ length: 30 }, (_, i) => exercise(`91${i}`, -7, `${String(12 + Math.floor(i / 3)).padStart(2, '0')}:${i % 3 * 20 || '00'}`, `${String(12 + Math.floor(i / 3)).padStart(2, '0')}:${i % 3 * 20 + 10}`, { exerciseType: 'YOGA', displayName: 'Yoga' })),
      ],
      sleep: [night('1', -1, { asleep: '440' }), night('2', -2), sleepPoint({ id: '3', start: at(-2, '18:00'), end: at(-2, '18:40'), asleep: '35', metadata: { nap: true, mainSleep: false, processed: true } })],
      weight: [{ weight: { weightGrams: 71400, sampleTime: { physicalTime: at(-1, '13:00'), utcOffset: '-18000s' } } }],
      rates: [{ dailyRestingHeartRate: { date: civil(-1), beatsPerMinute: '54' } }],
      steps: [-6, -5, -4, -3, -2, -1, 0].map((n, i) => ({ civilStartTime: { date: civil(n), time: {} }, steps: { countSum: String(6000 + i * 700) } })),
    });
    // A run Sid had already logged by hand.
    const page = await start(DESK);
    await page.repo('save', 'workouts', { date: day(-4), kind: 'run', duration_min: 35 });
    await page.go('settings');
    await page.getByText('Set up Google Health').click();
    await shot(page, 'settings-setup-1440');
    await page.getByLabel('Client ID').fill(w.clientId);
    await page.getByLabel('Client secret').fill(w.clientSecret);
    await page.getByRole('button', { name: 'Continue to Google' }).click();
    await page.getByText('Google Health is connected. The last 90 days are coming in now.').waitFor({ timeout: 30000 });
    assert.equal(new URL(page.url()).hash, '#settings', 'the result is gone from the address');
    await page.block('google_health').getByText(/Last synced/).waitFor({ timeout: 40000 });
    let rows = await inDb('workouts', user);
    const kinds = (list) => list.filter((r) => r.source === 'google_health' && r.kind !== 'mobility').map((r) => `${r.date} ${r.kind}`).sort();
    assert.deepEqual(kinds(rows), [`${day(-40)} hike`, `${day(-6)} gym`, `${day(-5)} walk`, `${day(-3)} gym`].sort(), 'every walk, no second run');
    assert.equal(rows.filter((r) => r.kind === 'mobility').length, 30, 'more than one page');

    // Hevy arrives second: its version replaces the Google copy.
    assert.equal((await call(user, { action: 'connect_hevy', api_key: w.hevyKey }, w)).status, 200);
    await page.getByRole('button', { name: 'Sync health data' }).click();
    await page.block('hevy').getByText(/Last synced/).waitFor({ timeout: 40000 });
    rows = await inDb('workouts', user);
    assert.deepEqual(kinds(rows), [`${day(-40)} hike`, `${day(-6)} gym`, `${day(-5)} walk`].sort());
    assert.equal(rows.filter((r) => r.date === day(-3)).length, 1);
    // And first: the Google copy of a new Hevy workout never appears.
    w.workouts.unshift(gym(-1));
    w.workouts[0].updated_at = new Date().toISOString();
    await syncAll(user, w);
    w.exercise.push(exercise('9006', -1, '15:01', '16:03', { exerciseType: 'WEIGHTLIFTING', displayName: 'Weights' }));
    await syncAll(user, w);
    assert.deepEqual((await inDb('workouts', user)).filter((r) => r.date === day(-1)).map((r) => r.source), ['hevy']);
    assert.equal((await syncAll(user, w)).changed, false);

    const sleep = await inDb('sleep_logs', user, '&deleted_at=is.null&order=date.desc');
    assert.deepEqual(sleep.map((s) => [s.date, s.hours]), [[day(-1), 7.33], [day(-2), 6.78]]);
    const [body] = await inDb('body_metrics', user);
    assert.deepEqual([body.date, body.weight_kg, body.resting_hr], [day(-1), 71.4, 54]);
    assert.equal((await inDb('step_logs', user)).length, 7);

    // His own correction of a night, and a deleted one, survive.
    await page.evaluate(async () => (await import('./js/db/sync.js')).syncNow());
    await until('sleep is on the device', async () => (await page.repo('list', 'sleep_logs')).length === 2);
    await page.repo('save', 'sleep_logs', { id: sleep[0].id, hours: 8 });
    await page.repo('remove', 'sleep_logs', sleep[1].id);
    await until('the edits are on the server', async () => { const now = await inDb('sleep_logs', user); return now.length === 1 && now[0].hours === 8; });
    await syncAll(user, w);
    assert.deepEqual((await inDb('sleep_logs', user)).map((s) => s.hours), [8]);

    await page.go('fitness');
    await page.getByText('Average, last 7 days').waitFor();
    await page.getByText('Google Health', { exact: true }).first().waitFor();
    await shot(page, 'fitness-1440');
    await page.go('mind');
    await page.locator('.panel', { hasText: 'Average, last 14 days' }).getByText('Google Health', { exact: true }).waitFor();
    await shot(page, 'mind-1440');
    await page.go('settings');
    await shot(page, 'settings-connected-1440');
    for (const route of ['fitness', 'mind', 'settings']) {
      await page.setViewportSize(PHONE.viewport);
      await page.go(route);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} scrolls sideways`);
      await shot(page, `${route}-connected-360`);
    }

    // Another account sees and touches none of it.
    const other = await newUser();
    assert.equal((await call(other, { action: 'status' }, w)).providers.google_health.status, 'none');
    await call(other, { action: 'disconnect', provider: 'google_health', remove_data: true }, w);
    assert.equal((await call(user, { action: 'status' }, w)).providers.google_health.status, 'connected');
    assert.ok(mock.granted(w));
    for (const secret of w.secrets) assert.ok(!log.includes(secret), 'a secret was logged');

    // Disconnect and take the entries along; what he logged himself stays.
    await page.block('google_health').getByRole('button', { name: 'Disconnect Google Health' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Remove entries' }).click();
    await page.getByText('Google Health disconnected and its entries removed.').waitFor();
    assert.ok(!mock.granted(w), 'the grant is revoked');
    rows = await inDb('workouts', user);
    assert.deepEqual([rows.filter((r) => r.source === 'google_health').length, rows.filter((r) => r.source === 'hevy').length, rows.filter((r) => !r.source).length], [0, 2, 1]);
    assert.equal((await inDb('step_logs', user)).length, 0);
    await page.block('google_health').getByText('Not connected').waitFor();
  });

  await check('an account connected before: everything new once, and training pages that use it', async ({ user, start }) => {
    const rolled = (n, key, value) => ({ civilStartTime: { date: civil(n), time: {} }, [key]: value });
    const daily = (n, key, value) => ({ [key]: { date: civil(n), ...value } });
    const last = Array.from({ length: 24 }, (_, i) => -i);
    const measured = (km, bpm, climb = 0) => ({ metricsSummary: { distanceMillimeters: km * 1e6, averageHeartRateBeatsPerMinute: String(bpm), caloriesKcal: km * 62, elevationGainMillimeters: climb * 1000 } });
    const staged = (n) => { const point = night(`n${n}`, n); point.sleep.summary.stagesSummary = [['DEEP', 70 + n], ['REM', 95], ['LIGHT', 242]].map(([type, minutes]) => ({ type, minutes: String(minutes) })); return point; };
    const w = mock.add({
      exercise: [
        exercise('run', -1, '15:00', '15:33', { exerciseType: 'TREADMILL', displayName: 'Treadmill run', ...measured(5.2, 151) }),
        exercise('twice', -8, '15:00', '15:40', { exerciseType: 'RUNNING', displayName: 'Run', ...measured(6.1, 149) }),
        exercise('hike', -2, '13:00', '16:10', { exerciseType: 'HIKING', displayName: 'Hike', ...measured(11, 118, 540) }),
        exercise('stairs', -9, '15:00', '15:35', { exerciseType: 'STAIRCLIMBER', displayName: 'Stairclimber', ...measured(0, 139) }),
        ...[-3, -4, -10, -17].map((n) => exercise(`walk${n}`, n, '15:00', '15:18', { exerciseType: 'WALKING', displayName: 'Walk', ...measured(1.39, 101, 6) })),
        exercise('nothing', -3, '17:00', '17:03', { exerciseType: 'WALKING', displayName: 'Walk', ...measured(0.2, 90) }),
      ],
      sleep: last.map(staged), refuse: ['altitude'],
      heart: [{ startTime: new Date(at(-1, '15:10')).toISOString(), endTime: new Date(at(-1, '15:15')).toISOString(), heartRate: { beatsPerMinuteMin: 120, beatsPerMinuteAvg: 155, beatsPerMinuteMax: 172 } }],
      rates: last.map((n) => daily(n, 'dailyRestingHeartRate', { beatsPerMinute: String(54 + (n % 3 === 0 ? 1 : 0) + (n === 0 ? 6 : 0)) })),
      signals: {
        distance: last.map((n) => rolled(n, 'distance', { millimetersSum: String(6100000 - n * 1000) })), floors: last.map((n) => rolled(n, 'floors', { countSum: '11' })),
        altitude: last.map((n) => rolled(n, 'altitude', { gainMillimetersSum: '34000' })), 'total-calories': last.map((n) => rolled(n, 'totalCalories', { kcalSum: 2410.2 })),
        'daily-vo2-max': last.filter((n) => n % 4 === 0).map((n) => daily(n, 'dailyVo2Max', { vo2Max: 43 + n / 20 })),
        'daily-heart-rate-variability': last.map((n) => daily(n, 'dailyHeartRateVariability', { averageHeartRateVariabilityMilliseconds: 48 + (n % 4) })),
        'daily-oxygen-saturation': last.map((n) => daily(n, 'dailyOxygenSaturation', { averagePercentage: 96.2, lowerBoundPercentage: 93.1 })),
        'daily-respiratory-rate': last.map((n) => daily(n, 'dailyRespiratoryRate', { breathsPerMinute: 14.6 + (n % 2) / 5 })),
      },
    });
    assert.match(await grant(user, w), /google_connected$/);
    await syncAll(user, w);

    const find = async (id) => (await inDb('workouts', user, `&external_id=eq.${id}`))[0];
    const page = await start(DESK);
    await until('the rows are on the device', async () => (await page.repo('list', 'workouts')).length === 8);
    await page.repo('save', 'workouts', { id: (await find('walk-10')).id, notes: 'With a friend', kind: 'hike' });
    await page.repo('remove', 'workouts', (await find('walk-17')).id);
    await until('his changes are on the server', async () => (await find('walk-10')).notes === 'With a friend' && (await find('walk-17')).deleted_at);
    // Turn the account back into what the first version left behind: a finished cursor and none of the new values.
    const mine = `user_id=eq.${user.id}`;
    const patch = (table, filter, values) => admin(`/rest/v1/${table}?${mine}${filter}`, { method: 'PATCH', body: JSON.stringify(values) });
    const [{ cursor: { links, filled, stamps, upTo, queue, queuedOn } }] = await inDb('health_connections', user, '');
    await patch('health_connections', '&provider=eq.google_health', { cursor: { links, filled, stamps, upTo, queue, queuedOn } });
    await patch('workouts', '', { activity: null, distance_km: null, avg_hr: null, max_hr: null, kcal: null, elevation_m: null });
    await patch('workouts', '&kind=eq.walk', { kind: 'other' });
    await admin(`/rest/v1/health_days?${mine}`, { method: 'DELETE' });
    const before = await find('walk-10');
    assert.ok((await syncAll(user, w)).changed);
    const rows = await inDb('workouts', user);
    assert.equal(rows.length, 7, 'nothing twice, nothing back, nothing under five minutes');
    const run = await find('run');
    assert.deepEqual([run.activity, run.distance_km, run.avg_hr, run.max_hr], ['TREADMILL', 5.2, 151, 172]);
    assert.deepEqual([(await find('walk-3')).kind, (await find('walk-3')).distance_km], ['walk', 1.39]);
    const kept = await find('walk-10');
    assert.deepEqual([kept.notes, kept.kind, kept.distance_km, Date.parse(kept.edited_at)], ['With a friend', 'hike', 1.39, Date.parse(before.edited_at)]);
    assert.ok((await find('walk-17')).deleted_at);
    let days = await inDb('health_days', user, '&order=date.desc');
    assert.equal(days.length, 24);
    assert.deepEqual([days[1].floors, days[1].elevation_m, days[1].total_kcal, days[1].sleep_deep_min, days[1].spo2_pct], [11, null, 2410, 69, 96.2], 'the refused type is the only blank');
    w.refuse = [];
    await syncAll(user, w);
    days = await inDb('health_days', user, '&order=date.desc');
    assert.deepEqual([days[1].elevation_m, days.at(-1).elevation_m], [34, 34], 'and it catches up on every day');
    assert.equal((await syncAll(user, w)).changed, false);

    // The goals stay sealed whatever a watch recorded.
    await page.evaluate(async () => (await import('./js/db/sync.js')).syncNow());
    await until('the daily signals are on the device', async () => (await page.repo('list', 'health_days')).length === 24);
    await page.go('half');
    await page.locator('.view[data-view="half"]').getByText(/offer/i).first().waitFor();
    assert.equal(await page.getByText('Treadmill').count() + await page.getByRole('heading', { name: 'Walks' }).count(), 0);

    await page.go('settings');
    await page.getByLabel('Unlock everything without an offer').check();
    await page.getByText('Goals are open and training plans start today.').waitFor();
    await until('the unlock and the plans are on the server', async () => (await inDb('settings', user))[0].manual_unlock && await page.evaluate(async () => (await (await import('./js/db/local.js')).getDb().outbox.count()) === 0));
    const [[race], [trek]] = [await inDb('races', user), await inDb('treks', user)];
    const replacePlan = async (table, list) => {
      await page.repo('removeMany', table, (await page.repo('list', table)).map((x) => x.id));
      await page.repo('saveMany', table, list.map((row) => ({ week_no: 1, description: 'Easy.', ...row })));
    };
    await replacePlan('run_plan_sessions', [[-8, 6], [-1, 5], [0, 8]].map(([n, km]) => ({ race_id: race.id, date: day(n), kind: 'easy', target_km: km })));
    await replacePlan('trek_plan_sessions', [[-9, 'stairs', 30], [-2, 'weighted_hike', 180], [0, 'cardio_base', 45]].map(([n, kind, minutes]) => ({ trek_id: trek.id, date: day(n), kind, target: { minutes, pack_kg: kind === 'cardio_base' ? 0 : 6 } })));
    // The same run typed in by hand counts once.
    await page.repo('save', 'runs', { date: day(-8), distance_km: 6, duration_s: 2400, kind: 'easy' });
    await page.go('half');
    const runs = page.locator('.panel').filter({ has: page.getByRole('heading', { name: 'Runs', exact: true }) });
    await runs.getByText('average 151 bpm, highest 172 bpm').waitFor();
    assert.equal(await runs.locator('.row').count(), 2, 'one row per run');
    await page.getByRole('heading', { name: 'Walks' }).waitFor();
    await page.getByRole('heading', { name: 'Endurance trend' }).waitFor();
    await shot(page, 'half-1440');
    await page.go('ebc');
    await page.getByRole('heading', { name: 'Time on feet' }).waitFor();
    await page.locator('.row', { hasText: 'Hike,' }).getByText(/3 h 10 min, 11 km/).waitFor();
    while (!await page.getByText(/^Recorded: 3 h 10 min/).count()) await page.getByRole('button', { name: 'Previous week' }).click();
    const session = page.locator('.plan-row', { hasText: 'Weighted hike' });
    await session.getByText('Done').waitFor();
    await shot(page, 'ebc-1440');
    await session.getByRole('button', { name: 'Add details' }).click();
    assert.equal(await page.getByRole('spinbutton', { name: 'Time' }).inputValue(), '190');
    await page.getByLabel('Pack weight').fill('7');
    await page.locator('dialog[open]').getByRole('button', { name: 'Save session' }).click();
    await session.getByText('Did 3 h 10 min, 7 kg pack').waitFor();
    assert.equal((await inDb('runs', user)).length <= 1, true, 'an import never writes a run');

    const recovery = () => page.evaluate(async () => {
      const [{ recoveryPanel }, { repo }] = await Promise.all([import('./js/ui/views/fitness-recovery.js'), import('./js/db/repo.js')]);
      const [d, sleep, metrics] = await Promise.all(['health_days', 'sleep_logs', 'body_metrics'].map((t) => repo.list(t)));
      document.querySelector('.view:not([hidden])').replaceChildren(recoveryPanel({ days: d, sleep, metrics, today: repo.today() }), recoveryPanel({ days: [], sleep: [], metrics: [], today: repo.today() }));
    });
    await page.go('fitness');
    await recovery();
    await page.locator('.recovery-row', { hasText: 'Resting heart rate' }).getByText(/Above your usual/).waitFor();
    await shot(page, 'recovery-1440');
    await page.setViewportSize(PHONE.viewport);
    const fits = async (name) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} scrolls sideways`); await shot(page, `${name}-360`); };
    await fits('recovery');
    for (const route of ['half', 'ebc']) { await page.go(route); await wait(300); await fits(route); }
  });

  await check('the site may be updated before the database', async ({ user, start }) => {
    let old = true;
    const page = await start(PHONE, (p) => p.route('**/rest/v1/health_days*', (route) => (old
      ? route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{"code":"PGRST205","message":"Could not find the table"}' }) : route.continue())));
    await page.getByText('Synced', { exact: true }).waitFor();
    await admin('/rest/v1/health_days', { method: 'POST', body: JSON.stringify({ user_id: user.id, date: day(-1), floors: 9 }) });
    old = false;
    await page.evaluate(async () => (await import('./js/db/sync.js')).syncNow());
    await until('the new table arrives once it exists', async () => (await page.repo('list', 'health_days'))[0]?.floors === 9);
  });

  await check('Google: refused, late, repeated and ended connections', async ({ user, start }) => {
    const w = mock.add({ deny: true });
    assert.match(await grant(user, w), /^http:\/\/127\.0\.0\.1:\d+\/#settings\?health=google_denied$/);
    w.deny = false;
    assert.match(await grant(user, w), /google_connected$/);
    const again = await fetch(w.lastCallback, { redirect: 'manual' });
    assert.deepEqual([again.status, again.headers.get('location')], [400, null], 'a state works once');
    // An old link.
    const { url } = await call(user, { action: 'google_start', return_to: APP }, w);
    const [row] = await admin(`/rest/v1/health_connections?user_id=eq.${user.id}`);
    row.secret.oauth.expires_at = new Date(Date.now() - 1000).toISOString();
    await admin(`/rest/v1/health_connections?user_id=eq.${user.id}`, { method: 'PATCH', body: JSON.stringify({ secret: row.secret }) });
    const late = (await fetch(url, { redirect: 'manual' })).headers.get('location');
    assert.match((await fetch(late, { redirect: 'manual' })).headers.get('location'), /google_expired$/);
    assert.equal((await syncAll(user, w)).providers.google_health.status, 'connected', 'the working connection was left alone');
    // Google ends it.
    w.dead = true;
    const ended = await syncAll(user, w);
    assert.equal(ended.providers.google_health.status, 'error');
    assert.match(ended.providers.google_health.last_error, /Connect again/);
    const page = await start(PHONE);
    await page.go('settings');
    await page.getByText('Needs attention').waitFor();
    await shot(page, 'settings-error-360');
    w.dead = false;
    w.scope = w.scope.split(' ').filter((s) => !s.includes('sleep')).join(' ');
    await page.getByRole('button', { name: 'Connect again' }).click();
    await page.getByText('Google did not get permission for sleep.').waitFor({ timeout: 30000 });
    for (const secret of w.secrets) assert.ok(!log.includes(secret), 'a secret was logged');
  });

  await check('without the function, offline, and the one-hour rule', async ({ user, start }) => {
    const calls = [];
    let deployed = false;
    const page = await start(PHONE, (p) => p.route('**/functions/v1/health-sync', (route) => {
      if (route.request().method() === 'POST') calls.push(route.request().postDataJSON().action);
      return deployed ? route.continue() : route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '{"code":"NOT_FOUND"}' });
    }));
    await until('a try at the start', () => calls.length > 0);
    await page.go('settings');
    await page.getByText(/^Not set up yet/).waitFor();
    assert.equal(await page.locator('.health .form-error, .toast').count(), 0, 'quiet');
    await shot(page, 'settings-not-deployed-360');
    deployed = true;
    await page.getByRole('button', { name: 'Check again' }).click();
    await page.getByText('Set up Hevy').waitFor();

    const show = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
    const syncs = () => calls.filter((a) => a === 'sync').length;
    const first = syncs();
    await show();
    await wait(800);
    assert.equal(syncs(), first, 'not again within the hour');
    await page.evaluate(async () => {
      const { getDb, getMeta, setMeta } = await import('./js/db/local.js');
      await setMeta(getDb(), 'health', { ...await getMeta(getDb(), 'health'), triedAt: Date.now() - 3700000 });
    });
    await show();
    await until('a sync after an hour', () => syncs() === first + 1);

    await page.go('fitness'); // no service worker here, so views must be loaded once
    await page.context().setOffline(true);
    await page.go('settings');
    await page.go('fitness');
    await page.go('settings');
    await page.getByText('Set up Hevy').click();
    await page.getByLabel('Hevy API key').fill(randomUUID());
    await page.getByRole('button', { name: 'Connect Hevy' }).click();
    await page.getByText('You are offline.').waitFor();
  });
} finally {
  await browser.close();
  server.close();
  serve.kill('SIGINT');
  await Promise.race([new Promise((resolve) => { serve.once('exit', resolve); }), wait(8000)]);
  await mock.close();
  await rm(temp, { recursive: true, force: true });
  for (const id of users) await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }).catch((err) => console.error(`left behind: ${err.message}`));
}
if (failed) console.log(log.split('\n').slice(-15).join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
