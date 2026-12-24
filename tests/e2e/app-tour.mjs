/**
 * End-to-end tour: the main path of every module, in a real browser against the local Supabase stack.
 *
 *   PLAYWRIGHT_PATH=/path/to/node_modules SUPABASE_BIN=/path/to/supabase node tests/e2e/app-tour.mjs
 *
 * Needs `supabase start` and a network connection for the CDN. Creates throwaway users and removes them.
 * ONLY=text runs the matching checks. SHOTS=folder saves a picture when a check fails.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { chromium } = createRequire(import.meta.url)(join(process.env.PLAYWRIGHT_PATH ?? join(ROOT, 'node_modules'), 'playwright'));
const cli = execFileSync(process.env.SUPABASE_BIN ?? 'supabase', ['status', '-o', 'json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const { API_URL, SECRET_KEY } = JSON.parse(cli.slice(cli.indexOf('{'), cli.lastIndexOf('}') + 1));
assert.match(API_URL, /127\.0\.0\.1|localhost/, 'this test only runs against a local stack');

const ROUTES = ['dashboard', 'career', 'train', 'half', 'ebc', 'fitness', 'mind', 'bike', 'money', 'diet', 'habits', 'review', 'settings', 'offer', 'more'];
const PHONE = { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1440, height: 900 } };

async function admin(path, init = {}) {
  const response = await fetch(API_URL + path, { ...init, headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', ...init.headers } });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
/** Rows of a table as the server has them, deleted ones left out. */
const inDb = (table, user, query = '') => admin(`/rest/v1/${table}?user_id=eq.${user.id}&deleted_at=is.null&select=*${query}`);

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
const DAY = 86400000;
/** Today, or a day n days away, where Sid lives. */
const day = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + n * DAY));

async function newUser() {
  const password = randomUUID();
  const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `tour-${randomUUID()}@example.test`, password, email_confirm: true }) });
  users.push(user.id);
  return { id: user.id, email: user.email, password };
}

/** A signed-in device, past its first sync, with shortcuts on the page object. */
async function open(user, { sunday, ...options } = DESK) {
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'America/New_York', ...options });
  const page = await context.newPage();
  if (sunday) { // the next Sunday evening, in a session that is still valid by then
    const now = new Date();
    const time = new Date(now.getTime() + ((7 - now.getDay()) % 7) * DAY);
    time.setHours(19, 0, 0, 0);
    await page.clock.install({ time });
    await context.route('**/auth/v1/token**', async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      if (json.expires_at) json.expires_at += 30 * 86400;
      await route.fulfill({ response, json });
    });
  }
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|WebSocket/.test(m.text())) problems.push(`console: ${m.text()}`); });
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
  page.press = (name, within = page) => within.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
  /** Fill the open dialog by field name and submit it; resolves once it has closed. */
  page.fillIn = async (values, submit) => {
    const form = page.locator('dialog[open] form').last();
    for (const [name, value] of Object.entries(values)) {
      const control = form.locator(`[name="${name}"]`).first();
      const kind = await control.evaluate((el) => (el.tagName === 'SELECT' ? 'select' : el.type));
      if (kind === 'select') await control.selectOption(value);
      else if (kind === 'radio') await form.locator(`[name="${name}"][value="${value}"]`).check({ force: true });
      else if (kind === 'checkbox') await control.setChecked(value);
      else await control.fill(String(value));
    }
    if (!submit) return;
    const filled = await form.elementHandle();
    await page.locator('dialog[open]').last().getByRole('button', { name: submit, exact: true }).click();
    await filled.waitForElementState('hidden');
  };
  /** Answer the confirmation on top. */
  page.confirm = async (label) => {
    const dialog = page.locator('dialog[open]').last();
    const shown = await dialog.elementHandle();
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await shown.waitForElementState('hidden');
  };
  page.synced = () => page.evaluate(async () => {
    const { onStatus } = await import('./js/db/sync.js');
    const { getDb } = await import('./js/db/local.js');
    for (const until = Date.now() + 40000; ;) {
      let status;
      onStatus((s) => { status = s; })();
      if (status.errors.length) throw new Error(`sync error: ${JSON.stringify(status.errors)}`);
      if (status.state === 'synced' && status.queued === 0 && await getDb().outbox.count() === 0) return;
      if (Date.now() > until) throw new Error(`not synced: ${JSON.stringify(status)}`);
      await new Promise((r) => { setTimeout(r, 150); });
    }
  });
  /** Names of the habits ticked on a day. */
  page.ticked = async (date = day()) => {
    const [habits, checks] = [await page.repo('list', 'habits'), await page.repo('list', 'habit_checks', { from: date, to: date })];
    return checks.filter((c) => c.count > 0).map((c) => habits.find((x) => x.id === c.habit_id).name).sort();
  };
  await page.synced();
  return page;
}

/** Wait until a check on stored data holds. */
async function until(what, probe, ms = 8000) {
  for (const end = Date.now() + ms; ;) {
    if (await probe()) return;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await new Promise((r) => { setTimeout(r, 100); });
  }
}

let passed = 0;
let failed = 0;
/** @param {(ctx: { user: object, page: import('playwright').Page, another: Function }) => Promise<void>} fn */
async function check(name, options, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  problems.length = 0;
  const pages = [];
  try {
    const user = await newUser();
    const start = async (o) => { const page = await open(user, o); pages.push(page); return page; };
    const page = await start(options.device);
    if (options.unlocked) {
      await page.go('settings');
      await page.getByLabel('Unlock everything without an offer').check();
      await page.getByText('Goals are open and training plans start today.').waitFor();
    }
    await fn({ user, page, another: start });
    assert.deepEqual(problems, []);
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(err.stack).split('\n').slice(0, 12).join('\n     ')}\n     ${problems.join('\n     ')}`);
    if (process.env.SHOTS && pages[0]) await pages[0].screenshot({ path: join(process.env.SHOTS, `tour-failed-${failed}.png`) });
  }
  for (const page of pages) await page.context().close();
}

/** Every visible control on the page is at least 44 px in the direction a finger can miss, or sits inside a label that is. */
const smallTargets = (page) => page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, summary')].filter((el) => el.checkVisibility() && !el.closest('.sr-only, .skip-link') && !el.matches('.sr-only')).map((el) => {
  const box = (el.closest('label') ?? el).getBoundingClientRect();
  const own = el.getBoundingClientRect();
  return { name: (el.getAttribute('aria-label') || el.textContent || el.name || el.type).trim().slice(0, 40), cls: el.className, w: Math.round(Math.max(box.width, own.width)), h: Math.round(Math.max(box.height, own.height)) };
}).filter((x) => x.h && (x.h < 43.5 || (x.w < 43.5 && !/day-(cell|pick)/.test(x.cls))))); // seven days share a phone's width

try {
  for (const unlocked of [false, true]) {
    await check(`every page fits a phone, ${unlocked ? 'open and empty' : 'sealed'}`, { device: PHONE, unlocked }, async ({ page }) => {
      const small = [];
      for (const route of ROUTES) {
        await page.go(route);
        await page.waitForTimeout(200);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} scrolls sideways`);
        assert.equal(await page.locator('.view h1').count(), 1, `${route} has one h1`);
        const sealed = await page.locator('.view .sealed-view').count();
        if (['half', 'ebc', 'bike'].includes(route)) assert.equal(sealed > 0, !unlocked, `${route} sealed`);
        if (['career', 'habits', 'review', 'fitness', 'mind', 'money', 'diet'].includes(route)) assert.equal(sealed, 0, `${route} never sealed`);
        small.push(...(await smallTargets(page)).map((t) => `${route}: ${t.name} (${t.cls}) ${t.w}x${t.h}`));
      }
      assert.deepEqual([...new Set(small)], [], 'controls under 44 px');
    });
  }

  await check('career: application, status, follow-up, company, outreach, and earlier scores', { device: DESK }, async ({ page, user }) => {
    await page.go('career');
    await page.press('Add application');
    await page.fillIn({ company: 'Figure', role: 'Controls Engineer' }, 'Add application');
    await page.getByLabel('Status of Controls Engineer at Figure').first().selectOption('interview');
    await page.getByText('Figure moved to Interview.').waitFor();
    const [row] = await page.repo('list', 'applications');
    assert.equal(row.status, 'interview');
    assert.equal(row.next_follow_up_on, day(7));
    assert.equal((await page.repo('list', 'application_events')).length, 2);
    assert.deepEqual(await page.ticked(), [], 'one a day is not two');
    await page.press('Log outreach');
    await page.fillIn({ person: 'Ada Marsh' }, 'Log outreach');
    assert.deepEqual(await page.ticked(), ['2 applications or outreach messages']);

    await page.press('Add company');
    await page.fillIn({ name: 'Mentee Robotics', website: 'https://example.com' }, 'Add company');
    await page.press('Edit Mentee Robotics');
    await page.fillIn({ name: 'Mentee', is_humanoid: true }, 'Save company');
    await page.press('Edit Mentee');
    await page.press('Delete company');
    await page.confirm('Delete company');
    await until('company gone', async () => !(await page.repo('list', 'companies')).some((c) => /Mentee/.test(c.name)));

    // An account old enough to have a last week: an application added late changes that week's scores.
    const settings = await page.repo('settings');
    await page.synced();
    // The server keeps created_at as it was, so only this device is told the older date.
    await page.evaluate(async ([id, stamp]) => (await import('./js/db/local.js')).getDb().settings.update(id, { created_at: stamp }), [settings.id, `${day(-30)}T15:00:00.000Z`]);
    await page.press('Add application');
    await page.fillIn({ company: 'Figure', role: 'Backdated', applied_on: day(-10), next_follow_up_on: day(1) }, 'Add application');
    await until('the earlier day is scored', async () => (await page.repo('list', 'daily_scores', { from: day(-10), to: day(-10) }))[0]?.score > 0);
    await page.synced();
    assert.equal((await inDb('applications', user)).length, 2);
  });

  await check('every page and the dialogs fit small phones, a phone on its side, tablets and big screens', { device: DESK, unlocked: true }, async ({ page }) => {
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const [width, height] of [[320, 568], [844, 390], [768, 1024], [1024, 768], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      for (const route of ROUTES) {
        await page.go(route);
        assert.ok(await sideways() <= 1, `${route} scrolls sideways at ${width} px`);
      }
      const rail = await page.locator('.tabbar').evaluate((el) => (getComputedStyle(el).display === 'none' ? 'none' : el.clientHeight > el.clientWidth ? 'left' : 'bottom'));
      assert.equal(rail, { 320: 'bottom', 844: 'left', 768: 'bottom' }[width] ?? 'none', `tabs at ${width} px`);
      await page.go('money');
      await page.press('Log expense');
      const dialog = page.locator('dialog[open]').last();
      const submit = dialog.getByRole('button', { name: 'Log expense', exact: true });
      await submit.scrollIntoViewIfNeeded();
      const box = await submit.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height, `the form's button can be reached at ${width} px`);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dialog-${width}.png` });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' }).catch(() => {});
    }
  });

  await check('quick log ticks habits once, on one device', { device: PHONE, unlocked: true }, async ({ page, user, another }) => {
    const second = await another(DESK);
    await page.go('dashboard');
    const quick = async (type) => { await page.press('Quick log'); await page.locator(`.quicklog-item[data-type="${type}"]`).click(); };
    const send = async (values) => { await page.fillIn(values); await page.locator('dialog[open] button[type=submit]').click(); await page.locator('dialog[open]').waitFor({ state: 'detached' }); };
    await quick('meditation');
    await send({ kind: 'morning_meditation', minutes: 30 });
    await quick('expense');
    await send({ amount: 12.5, note: 'Coffee' });
    assert.deepEqual(await page.ticked(), ['Log expenses', 'Morning meditation']);
    await page.go('habits');
    await page.getByRole('checkbox', { name: 'Log expenses' }).uncheck();
    await until('unticked', async () => (await page.ticked()).length === 1);
    await page.synced();
    await until('the other device has the log', async () => (await second.repo('list', 'transactions')).length === 1, 20000);
    await second.waitForTimeout(1500);
    assert.deepEqual(await second.ticked(), ['Morning meditation'], 'a pull does not tick');
    // Editing the same log leaves a hand-made choice alone.
    await page.go('money');
    await page.press(/Coffee/);
    await page.fillIn({ amount: 13 }, 'Save changes').catch(async () => { await page.locator('dialog[open] button[type=submit]').click(); });
    await page.synced();
    assert.deepEqual(await page.ticked(), ['Morning meditation']);
    assert.equal((await inDb('habit_checks', user)).filter((c) => c.count > 0).length, 1);
    // Scores settle: nothing keeps writing once nothing changes.
    const stamp = async () => JSON.stringify((await inDb('daily_scores', user)).map((s) => s.edited_at));
    await page.waitForTimeout(2500);
    await page.synced();
    const before = await stamp();
    await page.waitForTimeout(4000);
    assert.equal(await stamp(), before, 'two open devices do not rewrite the score in turns');
  });

  await check('mind: every entry can be logged, edited and deleted', { device: DESK, unlocked: true }, async ({ page, user }) => {
    await page.go('mind');
    const entries = [
      { table: 'meditation_sessions', open: 'Log practice', values: { kind: 'evening_cleaning', minutes: 20, quality: 4 }, save: 'Log practice', panel: 'Practice log', edit: { minutes: 25 }, saveEdit: 'Save practice' },
      { table: 'journal_entries', open: 'Write in journal', values: { body: 'A calm day.', mood: 4 }, save: 'Save entry', panel: 'Journal', edit: { body: 'A calm, long day.' }, saveEdit: 'Save entry' },
      { table: 'sleep_logs', open: 'Log sleep', values: { hours: 7.5, quality: 4 }, save: 'Save sleep', panel: 'Sleep', edit: { hours: 8 }, saveEdit: 'Save sleep' },
      { table: 'trainer_sessions', open: 'Log sitting', values: { with_whom: 'Priya', minutes: 30 }, save: 'Log sitting', panel: 'Sittings as a trainer', edit: { minutes: 40 }, saveEdit: 'Save sitting' },
    ];
    const panelOf = (e) => page.locator('.view .panel').filter({ has: page.getByRole('heading', { name: e.panel, exact: true }) });
    for (const e of entries) {
      await page.press(e.open);
      await page.fillIn(e.values, e.save);
      const [saved] = await page.repo('list', e.table);
      for (const [key, value] of Object.entries(e.values)) assert.equal(saved[key], value, `${e.table}.${key}`);
      await panelOf(e).getByRole('button', { name: /^Edit/ }).first().click();
      await page.fillIn(e.edit, e.saveEdit);
      const [edited, ...others] = await page.repo('list', e.table);
      assert.equal(others.length, 0, `${e.table}: an edit is not a second row`);
      for (const [key, value] of Object.entries(e.edit)) assert.equal(edited[key], value, `${e.table}.${key} after edit`);
    }
    assert.deepEqual(await page.ticked(), ['Evening cleaning', 'Sleep 7+ h']);
    for (const e of entries) {
      await panelOf(e).getByRole('button', { name: /^Delete/ }).first().click();
      await page.confirm('Delete');
      await until(`${e.table} empty`, async () => (await page.repo('list', e.table)).length === 0);
    }
    assert.deepEqual(await page.ticked(), ['Evening cleaning', 'Sleep 7+ h'], 'deleting never unticks');
    await page.synced();
    for (const e of entries) assert.equal((await inDb(e.table, user)).length, 0);
  });

  await check('fitness: workout with sets, repeat, records, body metrics', { device: DESK, unlocked: true }, async ({ page }) => {
    await page.go('fitness');
    await page.press('Log workout');
    const editor = page.locator('dialog[open]');
    await editor.locator('.exercise input').first().fill('Squat');
    const boxes = editor.locator('.set-row:not(.set-row--head) input');
    await boxes.nth(0).fill('60');
    await boxes.nth(1).fill('8');
    await page.fillIn({ duration_min: 45 }, 'Log workout');
    await page.locator('.panel', { hasText: 'Personal records' }).getByText('60 kg').first().waitFor();
    await page.press('Repeat last workout');
    await editor.locator('.set-row:not(.set-row--head) input').first().fill('65');
    await page.fillIn({}, 'Log workout');
    await page.getByText('New heaviest: Squat 65 kg').waitFor();
    assert.equal((await page.repo('list', 'workouts')).length, 2);
    await page.press(/^Delete Gym/);
    await page.confirm('Delete');
    await until('one workout and its sets left', async () => (await page.repo('list', 'workouts')).length === 1 && (await page.repo('list', 'workout_sets')).length === 1);

    await page.press('Log measurements');
    await page.fillIn({ weight_kg: 71.5, resting_hr: 56 }, 'Save measurements');
    await page.getByText('All entries (1)').click();
    await page.press('Edit Today');
    await page.fillIn({ weight_kg: 71 }, 'Save measurements');
    assert.equal((await page.repo('list', 'body_metrics'))[0].weight_kg, 71);
    await page.press('Delete Today');
    await page.confirm('Delete');
    await until('no metrics', async () => (await page.repo('list', 'body_metrics')).length === 0);
    await page.synced();
  });

  await check('fitness: the body map shows what was trained, by week and month', { device: DESK }, async ({ page, another }) => {
    const log = (date, title, exercises, extra = {}) => page.evaluate(async ([d, notes, list, more]) => {
      const { repo } = await import('./js/db/repo.js');
      const w = await repo.save('workouts', { date: d, kind: 'gym', duration_min: 70, notes, ...more });
      for (const [i, [exercise, sets, weight_kg]] of list.entries()) for (let n = 0; n < sets; n++) await repo.save('workout_sets', { workout_id: w.id, exercise, set_no: i * 10 + n + 1, reps: 8, weight_kg });
    }, [date, title, exercises, extra]);
    await page.go('fitness');
    await page.getByRole('heading', { name: 'Nothing lifted yet this week' }).waitFor();
    await log(day(), 'Leg day', [['Squat (Barbell)', 5, 80], ['Seated Leg Curl (Machine)', 4, 45], ['Cable Crunch', 3, 30]]);
    await log(day(-40), 'Push', [['Bench Press (Barbell)', 6, 60]]);
    const map = page.locator('.map-panel');
    await map.getByText('12 sets in 1 session').waitFor();
    await map.locator('.spread li', { hasText: 'Chest' }).getByText('0%').first().waitFor();
    await map.getByRole('button', { name: /^Quads/ }).click();
    await map.getByText('Squat (Barbell) (5)').waitFor();
    if (process.env.SHOTS) { await page.waitForTimeout(1200); await page.screenshot({ path: `${process.env.SHOTS}/map-desk.png`, fullPage: true }); }
    assert.equal(await page.locator('.map-stage--none').count(), 0, 'the browser draws the figure');
    await map.getByRole('button', { name: 'Front' }).click();
    // A tap in the middle of the figure finds the muscle there.
    await map.locator('.holo-canvas').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = await map.locator('.holo-canvas').boundingBox();
    await page.mouse.click(box.x + box.width * 0.47, box.y + box.height * 0.45);
    await map.locator('.muscle-detail h3').getByText('Abs').waitFor();
    await map.getByRole('radio', { name: 'Month' }).check({ force: true });
    await map.getByRole('button', { name: 'Earlier' }).click();
    const months = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)); // 40 days back is one or two months ago
    if (months(day()) - months(day(-40)) === 2) await map.getByRole('button', { name: 'Earlier' }).click();
    await map.getByText('6 sets in 1 session').waitFor();
    await page.getByRole('button', { name: /^3 exercises, 12 sets/ }).click();
    await page.locator('.workout-list').getByText('Seated Leg Curl (Machine)').waitFor();
    await page.synced();
    if (process.env.SHOTS) {
      const phone = await another(PHONE);
      await phone.go('fitness');
      await phone.locator('.map-panel').getByText('12 sets in 1 session').waitFor();
      await phone.waitForTimeout(1500);
      await phone.screenshot({ path: `${process.env.SHOTS}/map-phone.png`, fullPage: true });
    }
  });

  await check('money: transactions, CSV import with positive spending, undo', { device: DESK, unlocked: true }, async ({ page, user }) => {
    await page.go('money');
    await page.press('Log expense');
    await page.fillIn({ amount: 40.25, note: 'Groceries run' });
    await page.locator('dialog[open] button[type=submit]').click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    assert.equal((await page.repo('list', 'transactions'))[0].amount, 40.25);
    const csv = (rows) => ({ name: 'bank.csv', mimeType: 'text/csv', buffer: Buffer.from(`Date,Amount,Category,Description\n${rows.join('\n')}\n`) });
    const file = csv([`${day()},40.25,Groceries,Groceries run`, `${day(-1)},9.99,Streaming,Films`, `${day(-2)},22.10,Groceries,Market`]);
    await page.press('Import CSV');
    await page.locator('dialog[open] input[type=file]').setInputFiles(file);
    const positive = page.getByLabel('Positive, 12.50');
    await positive.waitFor({ state: 'attached' });
    assert.ok(await positive.isChecked(), 'a file with no negative amount is read as spending');
    await page.getByText('already logged, left out').waitFor();
    await page.getByLabel('Negative, −12.50').check({ force: true });
    await page.getByRole('button', { name: 'Import 3 transactions' }).waitFor(); // as income, none is a duplicate
    await page.getByLabel('Positive, 12.50').check({ force: true });
    await page.getByLabel(/Category for Streaming/).selectOption('__create');
    await page.press('Import 2 transactions');
    await page.getByText('Imported 2 transactions.').waitFor();
    assert.deepEqual((await page.repo('list', 'transactions')).map((t) => t.kind), ['expense', 'expense', 'expense']);
    assert.ok((await page.repo('list', 'categories')).some((c) => c.name === 'Streaming'));
    await page.press('Undo');
    await page.getByText('Import undone.').waitFor();
    assert.equal((await page.repo('list', 'transactions')).length, 1);
    assert.ok(!(await page.repo('list', 'categories')).some((c) => c.name === 'Streaming'));
    await page.synced();
    assert.equal((await inDb('transactions', user)).length, 1);
  });

  await check('diet: quick add, own meal, water, and the diet rule', { device: PHONE, unlocked: true }, async ({ page }) => {
    await page.go('diet');
    await page.locator('.segmented').getByLabel('Dinner').check({ force: true });
    await page.press(/^Log Paneer bhurji/);
    await page.press('Log meal');
    await page.fillIn({ description: 'Lentil soup', protein_g: 95 }, 'Log meal');
    for (let i = 0; i < 4; i++) { await page.press('Add 750 ml of water'); await until('water saved', async () => (await page.repo('list', 'water_logs')).length === i + 1); }
    assert.deepEqual(await page.ticked(), ['3 L water', 'Protein target hit']);
    // Calories and protein come from the words; a typed number stays; a correction is remembered.
    const box = () => page.locator('dialog[open]').last();
    const nums = async () => [await box().locator('[name=protein_g]').inputValue(), await box().locator('[name=kcal]').inputValue()];
    await page.press('Log meal');
    await page.fillIn({ description: '2 boiled eggs' });
    assert.deepEqual(await nums(), ['13', '150']);
    await box().getByText('Estimated from egg 100 g').waitFor();
    await page.fillIn({ kcal: 170, description: '3 boiled eggs' });
    assert.deepEqual(await nums(), ['19', '170']);
    await page.fillIn({}, 'Log meal');
    await page.press('Log meal');
    await page.fillIn({ description: '3 boiled eggs' });
    await until('the corrected number', async () => (await nums())[1] === '170');
    await box().getByRole('button', { name: 'Close' }).click();
    await page.repo('save', 'meals', { date: await page.repo('today'), slot: 'lunch', description: 'Pasta Alfredo with mixed veggies and mushrooms' });
    await page.press('Estimate 1 meal');
    await until('blanks filled', async () => (await page.repo('list', 'meals')).every((m) => m.kcal > 0 && m.protein_g > 0));
    assert.equal((await page.repo('list', 'meals')).find((m) => m.description === 'Lentil soup').protein_g, 95);
    await page.press('Manage quick meals');
    await page.press('Add quick meal');
    await page.fillIn({ name: 'Chicken wrap', protein_g: 30 });
    await page.locator('dialog[open]').last().getByRole('button', { name: 'Save quick meal' }).click();
    await page.locator('dialog[open] .form-error').waitFor();
    assert.ok(!(await page.repo('list', 'quick_meals')).some((m) => /chicken/i.test(m.name)));
    await page.synced();
  });

  await check('half marathon, Everest and bike: plans, a logged run, a new race date, a purchase', { device: DESK, unlocked: true }, async ({ page, user }) => {
    const sessions = await page.repo('list', 'run_plan_sessions', { orderBy: 'date' });
    assert.equal(sessions.at(-1).kind, 'race');
    await page.go('half');
    await page.press('Log run');
    await page.fillIn({ distance: 5, time: '30:00' }, 'Log run');
    assert.equal((await page.repo('list', 'runs'))[0].duration_s, 1800);
    await page.press('Edit race');
    await page.fillIn({ race_date: '2027-11-14' }, 'Save race');
    await page.confirm('Regenerate sessions');
    await until('the plan moved', async () => (await page.repo('list', 'run_plan_sessions', { orderBy: 'date' })).at(-1).date === '2027-11-14');
    const realign = page.locator('dialog[open]').getByRole('button', { name: 'Realign Everest plan' });
    if (await realign.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.confirm('Realign Everest plan');
    const runs = await page.repo('list', 'run_plan_sessions');
    assert.equal(new Set(runs.map((s) => s.date)).size, runs.length, 'one session a day');
    const longRuns = new Set(runs.filter((s) => ['long', 'race'].includes(s.kind)).map((s) => s.date));
    const longHikes = (await page.repo('list', 'trek_plan_sessions')).filter((s) => ['long_hike', 'hike', 'back_to_back'].includes(s.kind));
    assert.deepEqual(longHikes.filter((s) => longRuns.has(s.date)), [], 'no long run and long hike on one day');
    assert.equal((await page.repo('list', 'runs')).length, 1, 'logged runs are kept');

    await page.go('ebc');
    await page.getByRole('checkbox', { name: /Trekking poles/ }).check();
    await until('checked', async () => (await page.repo('list', 'checklist_items')).some((c) => c.done));
    await page.press('Edit trek');
    await page.fillIn({ planned_start: '2027-12-08' }, 'Save trek');
    await page.locator('dialog[open]').getByRole('button', { name: 'Regenerate sessions' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    await page.getByText('Wed, Dec 8, 2027').first().waitFor();

    await page.go('bike');
    await page.press('Add bike');
    await page.fillIn({ brand: 'Trek', model: 'FX 2', price: 899, shortlisted: true }, 'Add bike');
    await page.press('Record purchase');
    await page.fillIn({ bike_id: { index: 1 } });
    await page.locator('dialog[open] button[type=submit]').click();
    await page.getByRole('heading', { name: 'Your bike' }).waitFor();
    await page.synced();
    assert.equal((await inDb('bike_purchase', user)).length, 1);
    assert.equal((await inDb('races', user))[0].race_date, '2027-11-14');
  });

  await check('habits and weekly review', { device: { ...PHONE, sunday: true } }, async ({ page, user }) => {
    await page.go('habits');
    await page.press('Add habit');
    await page.fillIn({ name: 'Stretch' }, 'Add habit');
    await page.getByRole('checkbox', { name: 'Stretch' }).check();
    await until('ticked', async () => (await page.ticked(await page.repo('today'))).includes('Stretch'));
    await page.press(/^Edit Stretch/);
    await page.fillIn({ name: 'Stretch 10 min' }, 'Save habit');
    await page.go('review');
    await page.locator('[name=wins]').fill('Built the habit.');
    await page.press('Complete review');
    await until('review saved', async () => (await page.repo('list', 'weekly_reviews'))[0]?.completed_at);
    await page.synced();
    assert.equal((await inDb('weekly_reviews', user))[0].wins, 'Built the habit.');
  });

  await check('offline: habits, fitness and mind work and send later; a refused change can be retried', { device: PHONE, unlocked: true }, async ({ page, user }) => {
    for (const route of ['habits', 'fitness', 'mind']) await page.go(route);
    await page.synced();
    await page.context().setOffline(true);
    await page.go('habits');
    await page.getByRole('checkbox', { name: /LeetCode/ }).check();
    await page.go('fitness');
    await page.press('Log measurements');
    await page.fillIn({ weight_kg: 70 }, 'Save measurements');
    await page.go('mind');
    await page.press('Log practice');
    await page.fillIn({ minutes: 33 }, 'Log practice');
    await page.getByText('33 min').first().waitFor();
    assert.equal((await inDb('meditation_sessions', user)).length, 0);
    await page.context().setOffline(false);
    await page.synced();
    assert.equal((await inDb('meditation_sessions', user))[0].minutes, 33);
    assert.equal((await inDb('body_metrics', user)).length, 1);
    assert.equal((await inDb('habit_checks', user)).length, 2);

    let refuse = true;
    await page.context().route('**/rest/v1/journal_entries**', (route) => (refuse && route.request().method() !== 'GET'
      ? route.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"code":"23514","message":"refused by the test"}' }) : route.continue()));
    await page.press('Write in journal');
    await page.fillIn({ body: 'Kept through an error.' }, 'Save entry');
    await page.go('settings');
    await page.getByRole('button', { name: 'Retry failed changes' }).waitFor({ timeout: 20000 });
    refuse = false;
    await page.press('Retry failed changes');
    await until('the entry is sent', async () => (await inDb('journal_entries', user)).length === 1);
    await page.locator('.sync-status[data-state="synced"]').waitFor();
    assert.equal((await inDb('journal_entries', user))[0].body, 'Kept through an error.');
    assert.equal(await page.getByRole('button', { name: 'Retry failed changes' }).isVisible(), false);
  });

  await check('offer, revoke, a different offer, sign out', { device: DESK }, async ({ page, user }) => {
    const confirmOffer = async (company, start) => {
      await page.go('offer');
      await page.press('Enter details by hand');
      const form = page.locator('.offer-form form');
      await form.locator('[name=company]').fill(company);
      await form.locator('[name=role]').fill('Robotics Engineer');
      await form.locator('[name=start_date]').fill(start);
      await page.press('Confirm offer');
      await page.getByRole('heading', { name: 'Next steps' }).waitFor({ timeout: 30000 });
    };
    await confirmOffer('Figure', '2027-02-01');
    await page.go('mind');
    await page.press('Log practice');
    await page.fillIn({ minutes: 30 }, 'Log practice');
    await page.go('settings');
    await page.press('Offer was rescinded');
    await page.fillIn({ confirm: 'figure' });
    await page.confirm('Revoke offer');
    await page.getByText('3 goals are sealed until you confirm an offer.').waitFor();
    await page.go('ebc');
    await page.locator('.sealed-view').first().waitFor();
    await page.go('mind');
    await page.getByRole('button', { name: 'Log practice' }).first().waitFor();
    assert.equal((await page.repo('list', 'meditation_sessions')).length, 1, 'logs are kept');
    await confirmOffer('Apptronik', '2027-03-01');
    await page.synced();
    assert.equal((await inDb('offers', user, '&revoked_at=is.null')).length, 1);
    assert.deepEqual((await inDb('savings_goals', user, '&key=in.(bike,ebc)')).map((g) => g.start_funding_on), ['2027-03-15', '2027-03-15']);
    const runs = await inDb('run_plan_sessions', user, '&limit=1000');
    assert.equal(new Set(runs.map((r) => r.date)).size, runs.length, 'the second offer does not double the plan');
    await page.go('settings');
    await page.press('Sign out');
    await page.confirm('Sign out');
    await page.getByLabel('Email').waitFor();
    await page.waitForTimeout(2000); // a score keeper left running would log an error here
  });
} finally {
  await browser.close();
  server.close();
  for (const id of users) await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }).catch((err) => console.error(`left behind: ${err.message}`));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
