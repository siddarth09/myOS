/**
 * End-to-end test of the Offer Gate in the real app, against the local Supabase stack.
 *
 *   PLAYWRIGHT_PATH=/path/to/node_modules SUPABASE_BIN=/path/to/supabase node tests/e2e/offer-gate.mjs
 *
 * Needs `supabase start` and a network connection for the CDN. Makes its own sample letters and throwaway
 * users, and removes the users. SHOTS=/some/dir saves screenshots, ONLY=text runs the matching checks.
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
const PASSWORD = randomUUID();
const GATED = ['bike', 'ebc', 'fitness_mind', 'half_marathon', 'life_admin'];

const cli = execFileSync(process.env.SUPABASE_BIN ?? 'supabase', ['status', '-o', 'json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const { API_URL, SECRET_KEY } = JSON.parse(cli.slice(cli.indexOf('{'), cli.lastIndexOf('}') + 1));
assert.match(API_URL, /127\.0\.0\.1|localhost/, 'this test only runs against a local stack');

/** Call the API as admin, bypassing RLS. */
async function admin(path, init = {}) {
  const response = await fetch(API_URL + path, { ...init, headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${body}`);
  return body ? JSON.parse(body) : null;
}
const inDb = (table, user, filter = '') => admin(`/rest/v1/${table}?user_id=eq.${user.id}&deleted_at=is.null${filter}`);

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/$/, '/index.html');
  try {
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => { server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', resolve); });
const APP = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();

// ---- Sample letters ----

const pdf = async (html) => {
  const page = await browser.newPage();
  await page.setContent(`<style>body{font:12pt Georgia;line-height:1.5}td{padding:4px 40px 4px 0}h1{font-size:18pt}</style>${html}`);
  const bytes = await page.pdf({ format: 'Letter', margin: { top: '1in', bottom: '1in', left: '1in', right: '1in' } });
  await page.close();
  return bytes;
};
const LETTERS = {
  prose: await pdf(`<p>January 4, 2027</p><p>Dear Siddarth,</p>
    <p>Boston Dynamics, Inc. is pleased to offer you the position of Robotics Software Engineer. Your employment will begin on February 16, 2027.</p>
    <p>Your base salary will be $148,500 per year, paid semi-monthly, less applicable withholdings.</p>
    <p>Please sign and return this letter by January 15, 2027.</p><p>Sincerely,<br>People Team</p>`),
  twoPage: await pdf(`<h1>Humanoid</h1><p>December 18, 2026</p><p>Dear Siddarth,</p>
    <p>On behalf of Humanoid, I am delighted to offer you a full-time role. The main terms are set out below.</p>
    <table><tr><td>Position:</td><td>Senior Controls Engineer</td></tr><tr><td>Start date:</td><td>March 1, 2027</td></tr>
    <tr><td>Annual base salary:</td><td>$172,000</td></tr><tr><td>Location:</td><td>Boston, MA</td></tr></table>
    <p style="break-before:page">Compensation details</p>
    <p>You will receive a one-time sign-on bonus of $20,000, repayable if you leave within 12 months.</p>
    <p>Subject to board approval you will be granted equity of 12,000 stock options with an estimated value of $96,000, vesting over four years from March 1, 2027.</p>
    <p>You are eligible for a discretionary annual bonus of up to 10% of base salary.</p><p>This offer expires on January 8, 2027.</p>`),
  hourly: await pdf(`<p>Dear Siddarth,</p><p>We are excited to welcome you to Apptronik as a Robotics Technician. You will start on April 5, 2027.</p>
    <p>You will be paid an hourly rate of $62.50 per hour.</p>`),
  vague: await pdf(`<p>Hello Siddarth,</p><p>Skild AI would like you on the team. We will settle the details next week.</p>`),
  corrupt: Buffer.from('%PDF-1.7\nthis is not really a pdf\n%%EOF'),
};
const file = (name, buffer, mimeType = 'application/pdf') => ({ name, buffer, mimeType });

// ---- The app ----

const users = [];
const problems = [];

/** A new account in its own browser, signed in and past the first sync. */
async function open({ width = 1440, height = 1000, ...options } = {}) {
  const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `offer-${randomUUID()}@example.test`, password: PASSWORD, email_confirm: true }) });
  users.push(user.id);
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Storage hiccup|Failed to load resource|net::ERR|WebSocket/.test(m.text())) problems.push(`console: ${m.text()}`); });
  await page.goto(APP);
  await page.evaluate(async ([email, password]) => {
    const { error } = await (await import('./js/db/remote.js')).client().auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, [user.email, PASSWORD]);
  await page.waitForSelector('.app-main h1', { timeout: 30000 });
  await synced(page);
  return { page, context, user };
}
const repo = (page, method, ...args) => page.evaluate(async ([m, a]) => (await import('./js/db/repo.js')).repo[m](...a), [method, args]);
/** Nothing queued, twice in a row, since a flush can follow the last write by a moment. */
const synced = (page) => page.evaluate(async () => {
  const { onStatus } = await import('./js/db/sync.js');
  const { getDb } = await import('./js/db/local.js');
  const until = Date.now() + 40000;
  for (;;) {
    let status;
    onStatus((s) => { status = s; })();
    if (status.errors.length) throw new Error(`sync error: ${JSON.stringify(status.errors)}`);
    if (status.state === 'synced' && status.queued === 0 && await getDb().outbox.count() === 0) return;
    if (Date.now() > until) throw new Error(`not synced: ${JSON.stringify(status)}`);
    await new Promise((r) => { setTimeout(r, 150); });
  }
});
const go = async (page, hash, heading) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.getByRole('heading', { level: 1, name: heading }).waitFor(); };
const drop = async (page, letter) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose file' }).click()]);
  await chooser.setFiles(letter);
};
/** A real drop event, as from the desktop. */
const dragIn = (page, { name, buffer, mimeType }) => page.evaluate(([n, bytes, type]) => {
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(bytes)], n, { type }));
  const zone = document.querySelector('.drop-zone');
  for (const event of ['dragover', 'drop']) zone.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: data }));
}, [name, [...buffer], mimeType]);
const formReady = (page) => page.getByRole('heading', { name: 'Confirm your offer' }).waitFor({ timeout: 30000 });
const values = (page) => page.evaluate(() => Object.fromEntries([...document.querySelector('.offer-form form').elements].filter((e) => e.name).map((e) => [e.name, e.value])));
const confirm = async (page) => {
  await page.getByRole('button', { name: 'Confirm offer' }).click();
  await page.getByRole('heading', { name: 'Next steps' }).waitFor({ timeout: 30000 });
};
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`), fullPage: true }); };

async function assertSealed(page, user) {
  assert.equal((await repo(page, 'gateState')).open, false);
  if (user) assert.deepEqual((await inDb('goals', user, '&status=eq.sealed')).map((g) => g.key).sort(), GATED);
}
/** Everything confirm_offer promises, read from Postgres. */
async function assertUnlocked(user, { offer, payday }) {
  const [stored] = await inDb('offers', user);
  for (const [key, value] of Object.entries(offer)) assert.equal(stored[key], value, key);
  assert.ok(stored.confirmed_at);
  const goals = await inDb('goals', user, '&gated_by_offer=is.true');
  assert.deepEqual(goals.map((g) => g.key).sort(), GATED);
  assert.ok(goals.every((g) => g.status === 'active' && g.unlocked_at));
  assert.deepEqual((await inDb('savings_goals', user, '&key=in.(bike,ebc)')).map((g) => g.start_funding_on), [payday, payday]);
  assert.equal((await inDb('gate_events', user, '&event=eq.offer_confirmed')).length, 1);
  const [runs, treks] = await Promise.all([inDb('run_plan_sessions', user, '&order=date&limit=1000'), inDb('trek_plan_sessions', user, '&order=date&limit=1000')]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  assert.ok(runs.length > 50 && treks.length > 20, `${runs.length} runs, ${treks.length} trek sessions`);
  assert.ok(runs[0].date > today && treks[0].date > today, 'plans start after today');
  assert.deepEqual(runs.filter((r) => r.kind === 'race').map((r) => r.date), ['2027-11-07']);
  assert.equal(new Set(runs.map((r) => r.date)).size, runs.length, 'one run session a day');
  return stored;
}
const letterInStorage = async (path) => (await fetch(`${API_URL}/storage/v1/object/offer-letters/${path.split('/').map(encodeURIComponent).join('/')}`, { headers: { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}` } }));

let passed = 0;
let failed = 0;
async function check(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  problems.length = 0;
  let session;
  try {
    await fn(async (options) => { session = await open(options); return session; });
    assert.deepEqual(problems, []);
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(err.stack).split('\n').slice(0, 10).join('\n     ')}\n     ${problems.join('\n     ')}`);
    if (session) await shot(session.page, `failed-${failed}`);
  }
  await session?.context.close();
}

try {
  await check('two-page letter: read, matched, confirmed, unlocked, stored', async (start) => {
    const { page, user } = await start();
    const company = await repo(page, 'first', 'companies', { name: 'Humanoid' });
    const application = await repo(page, 'save', 'applications', { company_id: company.id, role: 'Controls Engineer', status: 'interview', applied_on: '2026-12-01' });
    await go(page, '#offer', 'Drop your offer letter');
    await shot(page, 'offer-1-drop');
    await dragIn(page, file('Humanoid offer (final).pdf', LETTERS.twoPage));
    await formReady(page);
    await shot(page, 'offer-2-confirm');
    const read = await values(page);
    assert.deepEqual([read.company, read.role, read.start_date, read.salary_amount, read.salary_period, read.currency, read.application_id],
      ['Humanoid', 'Senior Controls Engineer', '2027-03-01', '172000', 'year', 'USD', application.id]);
    await synced(page);
    await assertSealed(page, user);
    await page.locator('textarea[name=notes]').fill('Sign-on $20,000. 12,000 options over four years.');
    await page.getByRole('button', { name: 'Confirm offer' }).click();
    await page.locator('.is-unlocking').first().waitFor();
    await page.screenshot(process.env.SHOTS ? { path: join(process.env.SHOTS, 'offer-3-unlocking.png') } : {});
    await page.getByRole('heading', { name: 'Next steps' }).waitFor();
    assert.equal(await page.locator('.offer-stage a.offer-goal').count(), 5);
    await page.waitForTimeout(1000);
    await shot(page, 'offer-4-done');
    await synced(page);
    const stored = await assertUnlocked(user, { payday: '2027-03-15', offer: { company: 'Humanoid', role: 'Senior Controls Engineer', start_date: '2027-03-01', salary_amount: 172000, extraction_method: 'pdfjs-heuristic', notes: 'Sign-on $20,000. 12,000 options over four years.' } });
    assert.equal(stored.extracted.role.value, 'Senior Controls Engineer');
    const bytes = Buffer.from(await (await letterInStorage(stored.letter_path)).arrayBuffer());
    assert.deepEqual(bytes, LETTERS.twoPage);
    assert.equal((await inDb('applications', user))[0].status, 'offer');
    const events = await inDb('application_events', user);
    assert.deepEqual(events.map((e) => [e.status_from, e.status_to]), [['interview', 'offer']]);
    await page.reload();
    await page.getByRole('heading', { name: 'Offer confirmed' }).waitFor();
    await page.getByText('Senior Controls Engineer at Humanoid').waitFor();
    await shot(page, 'offer-5-confirmed');
  });

  await check('one-page prose letter with no application', async (start) => {
    const { page, user } = await start({ width: 360, height: 780, hasTouch: true, isMobile: true });
    await go(page, '#offer', 'Drop your offer letter');
    await shot(page, 'offer-m1-drop');
    await drop(page, file('offer.pdf', LETTERS.prose));
    await formReady(page);
    await shot(page, 'offer-m2-confirm');
    const read = await values(page);
    assert.deepEqual([read.company, read.role, read.start_date, read.salary_amount], ['Boston Dynamics', 'Robotics Software Engineer', '2027-02-16', '148500']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    await confirm(page);
    await page.waitForTimeout(1000);
    await shot(page, 'offer-m3-done');
    await synced(page);
    await assertUnlocked(user, { payday: '2027-02-28', offer: { company: 'Boston Dynamics', salary_amount: 148500, salary_period: 'year' } });
  });

  await check('hourly letter', async (start) => {
    const { page, user } = await start();
    await go(page, '#offer', 'Drop your offer letter');
    await drop(page, file('offer.pdf', LETTERS.hourly));
    await formReady(page);
    const read = await values(page);
    assert.deepEqual([read.company, read.role, read.start_date, read.salary_amount, read.salary_period], ['Apptronik', 'Robotics Technician', '2027-04-05', '62.5', 'hour']);
    await confirm(page);
    await synced(page);
    await assertUnlocked(user, { payday: '2027-04-15', offer: { salary_amount: 62.5, salary_period: 'hour' } });
  });

  await check('a vague letter flags what it could not read, in words', async (start) => {
    const { page } = await start();
    await go(page, '#offer', 'Drop your offer letter');
    await drop(page, file('offer.pdf', LETTERS.vague));
    await formReady(page);
    await shot(page, 'offer-vague');
    const role = page.locator('input[name=role]');
    assert.equal(await role.inputValue(), '');
    assert.match(await role.evaluate((el) => el.getAttribute('aria-describedby').split(' ').map((id) => document.getElementById(id).textContent).join(' ')), /Not found in the letter/);
    await page.getByRole('button', { name: 'Confirm offer' }).click(); // role is required
    await assertSealed(page);
    await role.fill('Research Engineer');
    assert.equal(await page.locator('label.field:has(input[name=role]) .field-flag').count(), 0);
  });

  await check('offline: confirmed on the device, sent when the connection returns', async (start) => {
    const { page, context, user } = await start();
    await go(page, '#offer', 'Drop your offer letter');
    await context.setOffline(true);
    await drop(page, file('offer.pdf', LETTERS.prose));
    await formReady(page);
    await page.getByText('Reading a PDF needs a connection the first time').waitFor();
    await shot(page, 'offer-offline');
    await page.locator('input[name=company]').fill('Figure');
    await page.locator('input[name=role]').fill('Controls Engineer');
    await page.locator('input[name=start_date]').fill('2027-01-31');
    await confirm(page);
    assert.equal((await repo(page, 'gateState')).open, true);
    assert.equal((await inDb('offers', user)).length, 0);
    await context.setOffline(false);
    await synced(page);
    const stored = await assertUnlocked(user, { payday: '2027-02-15', offer: { company: 'Figure', extraction_method: 'manual', salary_amount: null, salary_period: null } });
    assert.equal((await letterInStorage(stored.letter_path)).status, 200);
  });

  await check('files that cannot be used, and a damaged PDF', async (start) => {
    const { page } = await start();
    await go(page, '#offer', 'Drop your offer letter');
    await drop(page, file('notes.pages', Buffer.from('hello'), 'text/plain'));
    await page.getByText('That is not a PDF, PNG or JPG').waitFor();
    await dragIn(page, file('empty.pdf', Buffer.alloc(0)));
    await page.getByText('That file is empty').waitFor();
    await shot(page, 'offer-bad-file');
    await drop(page, file('damaged.pdf', LETTERS.corrupt));
    await formReady(page);
    await page.getByText('looks damaged and could not be read').waitFor();
    await assertSealed(page);
    await page.getByRole('button', { name: 'Use a different letter' }).click();
    await drop(page, file('letter.png', await page.screenshot(), 'image/png'));
    await formReady(page);
    await page.getByText('Pictures are not read automatically').waitFor();
  });

  await check('AI failure falls back to reading on the device', async (start) => {
    const { page } = await start();
    await repo(page, 'updateSettings', { ai_extraction: true });
    await page.route('**/functions/v1/extract-offer', (route) => route.fulfill({ status: 503, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":{"code":"ai_not_configured","message":"AI extraction is not set up."}}' }));
    await go(page, '#offer', 'Drop your offer letter');
    await drop(page, file('offer.pdf', LETTERS.prose));
    await formReady(page);
    await page.getByText('AI extraction is not set up. The letter was read on this device instead.').waitFor();
    assert.equal((await values(page)).company, 'Boston Dynamics');
  });

  await check('AI result fills the form and keeps its confidence', async (start) => {
    const { page } = await start();
    await repo(page, 'updateSettings', { ai_extraction: true });
    await page.route('**/functions/v1/extract-offer', (route) => route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ company: '1X Technologies', role: 'AI Engineer', start_date: '2027-05-03', salary_amount: 900000, salary_period: 'year', currency: 'NOK', confidence: { company: 0.99, role: 0.4, start_date: 0.9, salary_amount: 0.9, salary_period: 0.9, currency: 0.9 } }),
    }));
    await go(page, '#offer', 'Drop your offer letter');
    await drop(page, file('letter.png', await page.screenshot(), 'image/png'));
    await formReady(page);
    const read = await values(page);
    assert.deepEqual([read.company, read.currency, read.salary_amount], ['1X Technologies', 'NOK', '900000']);
    assert.equal(await page.locator('.field-flag').count(), 1);
  });

  await check('reduced motion: one toast, no animation', async (start) => {
    const { page } = await start({ reducedMotion: 'reduce' });
    await go(page, '#offer', 'Drop your offer letter');
    await page.getByRole('button', { name: 'Enter details by hand' }).click();
    await page.locator('input[name=company]').fill('Agility Robotics');
    await page.locator('input[name=role]').fill('Robotics Engineer');
    await confirm(page);
    await page.locator('.toast', { hasText: 'Offer confirmed. 5 goals unlocked.' }).waitFor();
    assert.equal(await page.locator('.toast').count(), 1);
    assert.equal(await page.locator('.offer-stage a.offer-goal').count(), 5);
  });

  await check('a failed confirm keeps the seal and the typed input; a reload keeps the draft', async (start) => {
    const { page, user } = await start();
    await go(page, '#offer', 'Drop your offer letter');
    await page.getByRole('button', { name: 'Enter details by hand' }).click();
    await page.locator('input[name=company]').fill('Figure');
    await page.locator('input[name=role]').fill('Controls Engineer');
    await page.evaluate(async () => { (await import('./js/db/repo.js')).repo.confirmOffer = async () => { throw new Error('The device storage is full.'); }; });
    await page.getByRole('button', { name: 'Confirm offer' }).click();
    await page.getByRole('alert').filter({ hasText: 'storage is full' }).waitFor();
    assert.equal((await values(page)).role, 'Controls Engineer');
    await assertSealed(page, user);
    assert.equal((await repo(page, 'list', 'run_plan_sessions')).length, 0);
    await go(page, '#career', 'Career');
    await go(page, '#offer', 'Confirm your offer');
    assert.equal((await values(page)).role, 'Controls Engineer');
    await page.reload();
    await formReady(page);
    assert.equal((await values(page)).company, 'Figure');
    await confirm(page);
  });

  await check('plans that fail to build can be retried; the offer stays confirmed', async (start) => {
    const { page } = await start();
    await go(page, '#offer', 'Drop your offer letter');
    await page.getByRole('button', { name: 'Enter details by hand' }).click();
    await page.locator('input[name=company]').fill('Figure');
    await page.locator('input[name=role]').fill('Controls Engineer');
    await page.evaluate(async () => {
      const { repo: r } = await import('./js/db/repo.js');
      const real = r.saveMany;
      r.saveMany = async () => { r.saveMany = real; throw new Error('Storage hiccup.'); };
    });
    await confirm(page);
    await page.getByText('the training plans were not created: Storage hiccup.').waitFor();
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('Training plans are ready').waitFor();
    assert.ok((await repo(page, 'list', 'run_plan_sessions')).length > 50);
  });

  await check('revoke, re-confirm with existing plans, and manual unlock', async (start) => {
    const { page, user } = await start();
    const byHand = async (company) => {
      await go(page, '#offer', 'Drop your offer letter');
      await page.getByRole('button', { name: 'Enter details by hand' }).click();
      await page.locator('input[name=company]').fill(company);
      await page.locator('input[name=role]').fill('Controls Engineer');
      await confirm(page);
    };
    await byHand('Figure');
    await synced(page);
    const sessions = (await inDb('run_plan_sessions', user, '&limit=1000')).length;
    await go(page, '#settings', 'Settings');
    await shot(page, 'settings-open');
    await page.getByRole('button', { name: 'Offer was rescinded' }).click();
    const revoke = page.getByRole('button', { name: 'Revoke offer' });
    assert.ok(await revoke.isDisabled());
    await page.getByLabel(/Type "Figure"/).fill('figure');
    await revoke.click();
    await page.getByText('goals are sealed until you confirm').waitFor();
    await synced(page);
    await assertSealed(page, user);
    assert.equal((await inDb('run_plan_sessions', user, '&limit=1000')).length, sessions, 'logs are kept');

    await byHand('Agility Robotics');
    await page.getByRole('button', { name: 'Rebuild from tomorrow' }).click();
    await page.getByText('Training plans are ready').waitFor();
    await synced(page);
    assert.equal((await inDb('run_plan_sessions', user, '&limit=1000')).length, sessions, 'rebuilt, not doubled');
    await repo(page, 'revokeOffer', (await repo(page, 'gateState')).offer.id);

    await go(page, '#settings', 'Settings');
    await page.getByLabel('Unlock everything without an offer').click();
    await page.locator('.manual-badge:visible').waitFor();
    await synced(page);
    assert.equal((await inDb('settings', user))[0].manual_unlock, true);
    await page.getByLabel('Unlock everything without an offer').click();
    await page.getByRole('button', { name: 'Seal goals' }).click();
    await page.getByText('Goals are sealed again').waitFor();
    await synced(page);
    await assertSealed(page, user);
  });

  await check('manual unlock on a new account creates the plans', async (start) => {
    const { page, user } = await start();
    await go(page, '#settings', 'Settings');
    await page.getByLabel('Unlock everything without an offer').click();
    await page.getByText('training plans start today').waitFor();
    await synced(page);
    assert.ok((await inDb('run_plan_sessions', user, '&limit=1000')).length > 50);
    assert.ok((await inDb('trek_plan_sessions', user, '&limit=1000')).length > 20);
  });
} finally {
  await browser.close();
  server.close();
  for (const id of users) await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }).catch((err) => console.error('cleanup', err.message));
}
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
