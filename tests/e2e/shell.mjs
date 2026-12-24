/**
 * End-to-end test of sign-in, the app frame and the service worker, against the local Supabase stack.
 *
 *   PLAYWRIGHT_PATH=/path/to/node_modules SUPABASE_BIN=/path/to/supabase node tests/e2e/shell.mjs
 *
 * Needs `supabase start`, a network connection for the CDN, and port 5173, the only address the local
 * Auth server sends links to. Creates throwaway users and removes them. ONLY=text runs the matching checks.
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
const { API_URL, SECRET_KEY, PUBLISHABLE_KEY, INBUCKET_URL, MAILPIT_URL } = JSON.parse(cli.slice(cli.indexOf('{'), cli.lastIndexOf('}') + 1));
assert.match(API_URL, /127\.0\.0\.1|localhost/, 'this test only runs against a local stack');
const MAIL = MAILPIT_URL ?? INBUCKET_URL;

async function admin(path, init = {}) {
  const response = await fetch(API_URL + path, { ...init, headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${body}`);
  return body ? JSON.parse(body) : null;
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
/** What the server pretends to be: a release, a missing file, a blank config. */
const site = { release: 'r1', missing: null, blank: false };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/$/, '/index.html');
  try {
    if (path === site.missing) throw new Error('missing');
    let body = await readFile(join(ROOT, path));
    // app.localhost stands for the deployed site: its own config, and no localhost exceptions.
    if (req.headers.host.startsWith('app.localhost')) {
      if (path === '/sw.js') body = String(body).replace(/const CACHE_VERSION = .*/, `const CACHE_VERSION = '${site.release}';`);
      if (path === '/js/ui/views/setup.js' || path === '/js/ui/views/habits.js') body = `${body}\nglobalThis.viewRelease = '${site.release}';`;
      if (path === '/js/config.js') {
        body = String(body)
          .replace(/PROJECT_URL = '[^']*'/, `PROJECT_URL = '${site.blank ? '' : API_URL}'`)
          .replace(/PROJECT_ANON_KEY = '[^']*'/, `PROJECT_ANON_KEY = '${site.blank ? '' : PUBLISHABLE_KEY}'`);
      }
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve, reject) => { server.on('error', reject); server.listen(5173, '127.0.0.1', resolve); });
const LOCAL = 'http://127.0.0.1:5173/';
const DEPLOYED = 'http://app.localhost:5173/';

const browser = await chromium.launch();
const emails = [];
const newEmail = () => { emails.push(`shell-${randomUUID()}@example.test`); return emails.at(-1); };
const problems = [];

async function open(context, url) {
  const page = await context.newPage();
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  await page.goto(url);
  return page;
}
async function askForLink(page, email) {
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
}
async function linkFor(email) {
  for (let i = 0; i < 40; i++) {
    const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    if (messages?.length) return (await (await fetch(`${MAIL}/api/v1/message/${messages[0].ID}`)).json()).HTML.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&');
    await new Promise((r) => { setTimeout(r, 250); });
  }
  throw new Error('No email arrived.');
}
const today = (page) => page.locator('.app-main h1').waitFor({ timeout: 30000 });
/** Sign in on any origin through the app's own client. */
async function signIn(page, account) {
  const { email, password } = account ?? { email: newEmail(), password: randomUUID() };
  if (!account) await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  await page.getByLabel('Email').waitFor();
  await page.evaluate(async ([e, p]) => {
    const { client } = await import('./js/db/remote.js');
    const { error } = await client().auth.signInWithPassword({ email: e, password: p });
    if (error) throw error;
  }, [email, password]);
  await today(page);
  await page.locator('.sync-status[data-state="synced"]').waitFor({ timeout: 30000 });
  return { email, password };
}
const controlled = (page) => page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
const cached = (page) => page.evaluate(async () => {
  const out = {};
  for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map((r) => r.url);
  return out;
});

let passed = 0;
let failed = 0;
async function check(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const context = await browser.newContext();
  problems.length = 0;
  try {
    await fn(context);
    assert.deepEqual(problems, []);
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(err.stack).split('\n').slice(0, 10).join('\n     ')}`);
  }
  await context.close();
}

try {
  await check('the emailed link signs in and seeds; the waiting tab follows', async (context) => {
    const email = newEmail();
    const first = await open(context, LOCAL);
    await askForLink(first, email);
    await first.getByText('Open it in this browser').waitFor();
    const second = await open(context, await linkFor(email));
    await today(second);
    await today(first);
    assert.equal(second.url().includes('code='), false);
    assert.deepEqual(await second.evaluate(async () => {
      const { repo } = await import('./js/db/repo.js');
      return [(await repo.list('goals')).length, (await repo.list('habits')).length];
    }), [6, 8]);
  });

  await check('a link opened in another browser says why; a used link says so', async (context) => {
    const email = newEmail();
    await askForLink(await open(context, LOCAL), email);
    const link = await linkFor(email);
    const other = await browser.newContext();
    const page = await open(other, link);
    await page.getByRole('alert').filter({ hasText: 'different browser' }).waitFor();
    await page.goto(link);
    await page.getByRole('alert').filter({ hasText: 'expired or was already used' }).waitFor();
    await other.close();
  });

  await check('the code from the email signs in; a wrong one is explained', async (context) => {
    const email = newEmail();
    await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, email_confirm: true }) });
    const page = await open(context, LOCAL);
    await askForLink(page, email);
    await page.getByText('My email shows a code').click();
    await page.getByLabel('Code from the email').fill('000000');
    await page.getByRole('button', { name: 'Sign in with code' }).click();
    await page.getByRole('alert').filter({ hasText: 'wrong or has expired' }).waitFor();
    // The local template has no code in it, so ask the Auth server for one.
    const { email_otp: code } = await admin('/auth/v1/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: 'magiclink', email }) });
    await page.getByLabel('Code from the email').fill(code);
    await page.getByRole('button', { name: 'Sign in with code' }).click();
    await today(page);
  });

  await check('a password set in Settings signs in on another device, with no email', async (context) => {
    const page = await open(context, LOCAL);
    const { email } = await signIn(page);
    await page.goto(`${LOCAL}#settings`);
    await page.getByRole('button', { name: 'Set password' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('New password').fill('a long test phrase ');
    await dialog.getByLabel('Repeat it').fill('something else');
    await dialog.getByRole('button', { name: 'Set password' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'different' }).waitFor();
    await dialog.getByLabel('Repeat it').fill('a long test phrase ');
    await dialog.getByRole('button', { name: 'Set password' }).click();
    await dialog.waitFor({ state: 'detached' });

    const other = await browser.newContext();
    const second = await open(other, LOCAL);
    await second.getByLabel('Email').fill(email);
    await second.getByLabel('Password').fill('wrong password');
    await second.getByRole('button', { name: 'Sign in', exact: true }).click();
    await second.getByRole('alert').filter({ hasText: 'do not match' }).waitFor();
    await second.getByLabel('Password').fill('a long test phrase ');
    await second.getByRole('button', { name: 'Sign in', exact: true }).click();
    await today(second);
    await other.close();
  });

  await check('a session ended by the server says so and keeps unsent changes', async (context) => {
    const page = await open(context, LOCAL);
    const account = await signIn(page);
    await page.evaluate(async () => {
      const { client } = await import('./js/db/remote.js');
      const { data } = await client().auth.getSession();
      await fetch(`${client().supabaseUrl}/auth/v1/logout?scope=global`, { method: 'POST', headers: { apikey: client().supabaseKey, Authorization: `Bearer ${data.session.access_token}` } });
      const stored = JSON.parse(localStorage.getItem('athlete-os-auth'));
      localStorage.setItem('athlete-os-auth', JSON.stringify({ ...stored, expires_at: 1 }));
      const { repo } = await import('./js/db/repo.js');
      await repo.save('companies', { name: 'Written after the session ended' });
      await (await import('./js/db/sync.js')).syncNow();
    });
    await page.getByText('You were signed out').waitFor();
    await signIn(page, account);
    const [user] = (await admin('/auth/v1/admin/users?per_page=1000')).users.filter((u) => u.email === account.email);
    assert.equal((await admin(`/rest/v1/companies?user_id=eq.${user.id}&name=eq.Written after the session ended`)).length, 1);
  });

  await check('blank config shows setup; a first sync offline explains itself', async (context) => {
    site.blank = true;
    await (await open(context, DEPLOYED)).getByRole('heading', { name: 'Connect your database' }).waitFor();
    site.blank = false;
    const other = await browser.newContext();
    const page = await open(other, LOCAL);
    await page.getByLabel('Email').waitFor();
    await controlled(page);
    await page.route('**/rest/v1/**', (route) => route.abort());
    const email = newEmail();
    const password = randomUUID();
    await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
    await page.evaluate(async ([e, p]) => (await import('./js/db/remote.js')).client().auth.signInWithPassword({ email: e, password: p }), [email, password]);
    await page.getByText('You are offline').waitFor();
    await page.unroute('**/rest/v1/**');
    await page.getByRole('button', { name: 'Try again' }).click();
    await today(page);
    await other.close();
  });

  await check('installed: starts, reads a PDF letter and signs out offline; nothing of Supabase is cached', async (context) => {
    const maker = await browser.newPage();
    await maker.setContent('<p>Dear Sid,</p><p>Acme Robotics Inc. is pleased to offer you the position of Robotics Engineer. Your start date is February 1, 2027. Your base salary is $145,000 per year.</p>');
    const letter = await maker.pdf();
    await maker.close();
    const page = await open(context, DEPLOYED);
    await signIn(page);
    await controlled(page);
    await page.waitForFunction(async () => (await Promise.all(['pdf.min.mjs', 'pdf.worker.min.mjs'].map((f) => caches.match(`https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/${f}`)))).every(Boolean), null, { timeout: 60000 });
    const urls = Object.values(await cached(page)).flat();
    assert.deepEqual(urls.filter((u) => !u.startsWith(DEPLOYED) && !u.startsWith('https://cdn.jsdelivr.net/')), []);

    await context.setOffline(true);
    await page.goto(`${DEPLOYED}#offer`);
    await page.reload();
    await page.getByRole('heading', { name: 'Drop your offer letter' }).waitFor();
    await page.locator('input[type=file]').setInputFiles({ name: 'offer.pdf', mimeType: 'application/pdf', buffer: letter });
    await page.getByRole('heading', { name: 'Confirm your offer' }).waitFor();
    assert.equal(await page.getByLabel('Base salary').inputValue(), '145000');
    await page.goto(`${DEPLOYED}#settings`);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Sign out' }).click();
    await page.getByLabel('Email').waitFor();
    assert.equal(await page.getByText('You were signed out').count(), 0);
    await page.reload();
    await page.getByLabel('Email').waitFor();
  });

  await check('an update is all or nothing, and an old tab never mixes versions', async (context) => {
    site.release = 'r1';
    const page = await open(context, DEPLOYED);
    await signIn(page);
    await controlled(page);
    const old = await open(context, `${DEPLOYED}#career`);
    await today(old);

    site.release = 'r2';
    site.missing = '/js/router.js';
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update().catch(() => {}); });
    await page.waitForFunction(async () => {
      const { installing, waiting } = await navigator.serviceWorker.getRegistration();
      return !installing && !waiting && !await caches.has('athlete-os-shell-r2') && caches.has('athlete-os-shell-r1');
    });

    site.missing = null;
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
    await page.getByText('New version ready.').waitFor({ timeout: 60000 });
    await page.evaluate(() => { location.hash = '#habits'; });
    await page.waitForFunction(() => globalThis.viewRelease === 'r1');
    const reloaded = page.waitForEvent('load');
    await page.locator('.toast', { hasText: 'New version ready.' }).getByRole('button', { name: 'Reload' }).click();
    await reloaded;
    await page.waitForFunction(() => globalThis.viewRelease === 'r2');
    await old.getByText('Updated in another tab.').waitFor();
    const fresh = old.waitForEvent('load');
    await old.evaluate(() => { location.hash = '#habits'; });
    await fresh;
    await old.waitForFunction(() => globalThis.viewRelease === 'r2');
  });

  await check('dialogs guard typed text, and toasts work above them', async (context) => {
    const page = await open(context, `${LOCAL}#career`);
    await signIn(page);
    await page.getByRole('button', { name: 'Add application' }).first().click();
    const dialog = page.locator('dialog').first();
    await dialog.getByLabel('Role').fill('Controls engineer');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await dialog.getByLabel('Role').inputValue(), 'Controls engineer');
    await page.evaluate(async () => (await import('./js/ui/components/toast.js')).toast('Above', { actionLabel: 'Press', onAction: () => { globalThis.pressed = true; }, duration: 0 }));
    await page.getByRole('button', { name: 'Press' }).click({ timeout: 3000 });
    assert.equal(await page.evaluate(() => globalThis.pressed), true);
    await page.evaluate(async () => (await import('./js/ui/components/toast.js')).toast('Stays', { duration: 0 }));
    await dialog.getByRole('button', { name: 'Close' }).click();
    await page.getByText('Stays').waitFor();
    assert.equal(await page.locator('dialog').count(), 0);
  });

  await check('every page draws under the content security policy, with working links and names', async (context) => {
    const page = await open(context, LOCAL);
    await signIn(page);
    await page.evaluate(async () => (await import('./js/db/repo.js')).repo.setManualUnlock(true));
    const routes = await page.evaluate(async () => Object.keys((await import('./js/ui/routes.js')).ROUTES));
    for (const route of routes) {
      await page.evaluate((r) => { location.hash = `#${r}`; }, route);
      await page.locator(`.view[data-view="${route}"] h1`).first().waitFor();
      await page.waitForTimeout(300);
      assert.equal(await page.getByText('This page did not load').count(), 0, route);
      const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')]
        .filter((el) => !el.textContent.trim() && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.labels?.length).map((el) => el.outerHTML.slice(0, 120)));
      assert.deepEqual(unnamed, [], route);
    }
  });

  await check('a refused offer explains itself, and the Career badge counts outreach', async (context) => {
    const page = await open(context, LOCAL);
    await signIn(page);
    await page.evaluate(async () => {
      const { repo } = await import('./js/db/repo.js');
      await repo.save('outreach', { person: 'Ada', sent_on: '2026-01-01', follow_up_on: '2026-01-08' });
      await repo.confirmOffer({ offer: { company: 'Acme', role: 'Engineer', salary_period: 'fortnight' } });
      await (await import('./js/db/sync.js')).syncNow();
    });
    await page.locator('.sidebar [data-route="career"] .nav-count', { hasText: '1' }).waitFor();
    await page.locator('.sync-status[data-state="error"]').click();
    await page.getByText('Your goals are open on this device only.').waitFor();
    await page.locator('dialog').getByRole('button', { name: 'Discard' }).click();
    await page.getByText('your goals are sealed again').waitFor();
    await page.getByRole('button', { name: 'Discard change' }).click();
    await page.locator('.sync-status[data-state="synced"]').waitFor();
  });
} finally {
  await browser.close();
  server.close();
  const { users } = await admin('/auth/v1/admin/users?per_page=1000');
  for (const user of users.filter((u) => emails.includes(u.email))) await admin(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' }).catch((err) => console.error(`Could not remove test user: ${err.message}`));
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
