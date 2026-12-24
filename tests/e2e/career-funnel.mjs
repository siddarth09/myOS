/**
 * End-to-end check of Career's funnel, cold applications and conversations, on a laptop and a phone, against the local Supabase stack.
 *
 *   PLAYWRIGHT_PATH=/path/to/node_modules SUPABASE_BIN=/path/to/supabase node tests/e2e/career-funnel.mjs
 *
 * Needs `supabase start` and a network connection for the CDN. Creates throwaway users with invented data and removes them.
 * SHOTS=folder saves pictures. DATA=file.json (an Athlete OS export) loads that instead and only takes the pictures.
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

async function admin(path, init = {}) {
  const response = await fetch(API_URL + path, { ...init, headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', ...init.headers } });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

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
/** Today, or a day n days away, where Sid lives. */
const day = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + n * 86400000));

/** 40 applications: 34 applied (20 cold), 2 screens (1 cold), 1 interview (cold), 3 rejected, one of them after an interview. */
function invented() {
  const companies = Array.from({ length: 20 }, (_, i) => ({ id: randomUUID(), name: `Example Robotics ${String(i + 1).padStart(2, '0')}`, tier: i < 2 ? 1 : 2, is_humanoid: i < 8 }));
  const applications = [];
  const application_events = [];
  const add = (n, status, applied, moves = []) => {
    const id = randomUUID();
    applications.push({ id, company_id: companies[n % 20].id, role: `Robotics Engineer ${n + 1}`, status, applied_on: day(-applied), last_contact_on: moves.length ? day(-moves.at(-1)[1]) : null, next_follow_up_on: null });
    let from = null;
    for (const [to, ago] of [['applied', applied], ...moves]) {
      application_events.push({ id: randomUUID(), application_id: id, status_from: from, status_to: to, happened_on: day(-ago) });
      from = to;
    }
  };
  for (let i = 0; i < 14; i++) add(i, 'applied', 1 + i);
  for (let i = 0; i < 20; i++) add(14 + i, 'applied', 25 + 2 * i);
  add(34, 'screen', 20, [['screen', 6]]);
  add(35, 'screen', 60, [['screen', 36]]);
  add(36, 'interview', 80, [['interview', 50]]);
  add(37, 'rejected', 60, [['interview', 40], ['rejected', 30]]);
  add(38, 'rejected', 20, [['rejected', 12]]);
  add(39, 'rejected', 15, [['rejected', 11]]);
  return { companies, applications, application_events };
}

async function open(options) {
  const password = randomUUID();
  const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: `career-${randomUUID()}@example.test`, password, email_confirm: true }) });
  users.push(user.id);
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'America/New_York', ...options });
  const page = await context.newPage();
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|WebSocket/.test(m.text())) problems.push(`console: ${m.text()}`); });
  await page.goto(APP);
  await page.evaluate(async ([email, pass]) => {
    const { error } = await (await import('./js/db/remote.js')).client().auth.signInWithPassword({ email, password: pass });
    if (error) throw error;
  }, [user.email, password]);
  await page.locator('.app-main h1').waitFor({ timeout: 30000 });
  page.repo = (method, ...args) => page.evaluate(async ([m, a]) => (await import('./js/db/repo.js')).repo[m](...a), [method, args]);
  page.go = async (route) => {
    await page.evaluate((r) => { location.hash = `#${r}`; }, route);
    await page.locator(`.view[data-view="${route}"] h1`).first().waitFor();
  };
  page.shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`), fullPage: true }); };
  page.userId = user.id;
  return page;
}

async function until(what, probe, ms = 12000) {
  for (const end = Date.now() + ms; ;) {
    if (await probe()) return;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await new Promise((r) => { setTimeout(r, 100); });
  }
}

async function load(page, data) {
  for (const table of ['companies', 'applications', 'application_events']) {
    const own = data[table].map(({ user_id, created_at, updated_at, edited_at, deleted_at, ...row }) => row);
    await page.repo('saveMany', table, own);
  }
}

const careerGoal = async (page) => (await page.repo('list', 'goals')).find((g) => g.key === 'career');
const panel = (page, title) => page.locator('section.panel').filter({ has: page.getByRole('heading', { level: 2, name: title }) });
const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways');

try {
  const real = process.env.DATA && JSON.parse(await readFile(process.env.DATA, 'utf8')).tables;
  for (const [name, options] of [['desk', { viewport: { width: 1440, height: 900 } }], ['phone', { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true }]]) {
    const page = await open(options);
    await load(page, real ?? invented());
    await page.go('career');
    await page.locator('.funnel').waitFor();
    await fits(page);
    await page.shot(`career-${name}`);
    if (real) {
      console.log(await page.locator('.module-header').innerText(), '\n', await page.locator('.career-funnel').innerText());
      await page.go('dashboard');
      console.log(await page.locator('.next-step').innerText());
      continue;
    }

    // The numbers
    assert.deepEqual(await page.locator('.funnel-count').allInnerTexts(), ['40', '4', '2', '0']);
    assert.match(await page.locator('.funnel').innerText(), /10% got here[\s\S]*2 of 4 got here/);
    assert.equal(await page.locator('.funnel-summary').innerText(), '4 of 40 applications led to a conversation and 2 reached an interview. 2 said no outright, 14 are still waiting and 20 never answered in 21 days.');
    assert.match(await page.locator('.module-header').innerText(), /15 applications in play, 22 gone cold/);
    assert.match(await page.locator('.module-header .ring').getAttribute('aria-label'), /60 percent, Interviewed/);

    // Ring and stored number agree, and saving it settles.
    await until('progress saved', async () => Number((await careerGoal(page)).progress_pct) === 60);
    const saved = (await careerGoal(page)).edited_at;
    await page.go('dashboard');
    assert.match(await page.locator('.next-step').innerText(), /Plan the next step with Example Robotics 15[\s\S]*6 days since last contact/);
    await page.waitForTimeout(3000);
    assert.equal(Date.parse((await careerGoal(page)).edited_at), Date.parse(saved), 'nothing is written once they agree');
    await page.go('career');

    // Cold ones are off the board and the "In play" list, and have a place of their own.
    if (name === 'desk') {
      assert.equal(await page.locator('.board-col').first().locator('.board-card').count(), 5);
      assert.match(await page.locator('.board-col-head').first().innerText(), /14/);
      await page.getByRole('button', { name: 'Show all 14' }).click();
      assert.equal(await page.locator('.board-col').first().locator('.board-card').count(), 14);
      await page.getByRole('button', { name: 'Show all 22 cold' }).click();
      assert.equal(await page.locator('.cold-rows .row').count(), 22);
      await page.getByLabel('Search applications').fill('Engineer 30');
      assert.equal(await page.locator('.cold-rows .row').count(), 1);
      await page.getByLabel('Search applications').fill('');
    } else {
      await page.locator('.filter-row .chip', { hasText: 'Cold' }).click();
      assert.equal(await page.locator('.cold-rows .row').count(), 6);
      await page.shot('career-phone-cold');
    }

    // Following up brings a cold one back; Undo puts it away again.
    const worth = panel(page, /Worth one more message/);
    assert.equal(await worth.locator('.row').count(), 2);
    const interview = (await page.repo('list', 'applications', { where: { status: 'interview' } }))[0];
    const now = async () => page.repo('get', 'applications', interview.id);
    await worth.getByRole('button', { name: /^Followed up: Example Robotics 17/ }).click();
    await panel(page, 'Active conversations (2)').waitFor();
    assert.deepEqual([(await now()).last_contact_on, (await now()).next_follow_up_on], [day(), day(7)]);
    assert.match(await page.locator('.module-header .ring').getAttribute('aria-label'), /Interviewing/);
    await page.getByRole('button', { name: 'Undo' }).last().click();
    await panel(page, 'Worth one more message (2)').waitFor();
    assert.deepEqual([(await now()).last_contact_on, (await now()).next_follow_up_on], [day(-50), null]);

    // Closing asks why; no reply is not a reply.
    await worth.getByRole('button', { name: /^Close: Example Robotics 17/ }).click();
    await page.shot(`career-${name}-close`);
    await page.getByRole('button', { name: 'No reply, stop waiting' }).click();
    await panel(page, 'Worth one more message (1)').waitFor();
    assert.deepEqual([(await now()).status, (await now()).last_contact_on], ['withdrawn', day(-50)]);
    assert.deepEqual(await page.locator('.funnel-count').allInnerTexts(), ['40', '4', '2', '0'], 'it still reached the interview');
    await until('progress follows', async () => Number((await careerGoal(page)).progress_pct) === 30);
    await page.getByRole('button', { name: 'Undo' }).last().click();
    await until('reopened', async () => (await now()).status === 'interview');
    await panel(page, 'Worth one more message (2)').waitFor();

    // A conversation without a next step asks for one.
    await panel(page, /Active conversations/).getByRole('button', { name: /^Set follow-up/ }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Set follow-up' }).click();
    await panel(page, /Active conversations/).getByRole('button', { name: /^Change date/ }).waitFor();
    await page.go('dashboard');
    await page.locator('.next-step h2', { hasText: 'Send' }).waitFor();

    // The limit is a setting.
    await page.evaluate(async () => (await import('./js/db/repo.js')).repo.updateSettings({ cold_after_days: 365 }));
    await page.go('career');
    await page.getByText('37 applications in play. Target').waitFor();
    assert.equal(await panel(page, /Worth one more message/).count(), 0);
    await fits(page);
    assert.deepEqual(problems, []);
    await until('the server has it', async () => Number((await admin(`/rest/v1/goals?user_id=eq.${page.userId}&key=eq.career&select=progress_pct`))[0].progress_pct) === 60);
    console.log(`ok   ${name}`);
  }
} finally {
  await browser.close();
  server.close();
  for (const id of users) await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }).catch((err) => console.error(`left behind: ${err.message}`));
}
