/**
 * End-to-end test of the data layer against the local Supabase stack.
 *
 *   PLAYWRIGHT_PATH=/path/to/node_modules SUPABASE_BIN=/path/to/supabase node tests/e2e/sync.mjs
 *
 * Needs `supabase start`. Creates throwaway users and removes them. The secret key is read from
 * `supabase status` at run time and is only used here, never by the app.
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

const cli = execFileSync(process.env.SUPABASE_BIN ?? 'supabase', ['status', '-o', 'json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const { API_URL, SECRET_KEY } = JSON.parse(cli.slice(cli.indexOf('{'), cli.lastIndexOf('}') + 1));
assert.match(API_URL, /127\.0\.0\.1|localhost/, 'this test only runs against a local stack');

/** Call the API as admin, bypassing RLS. */
async function admin(path, init = {}) {
  const response = await fetch(API_URL + path, {
    ...init, headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${body}`);
  return body ? JSON.parse(body) : null;
}
const inDb = (table, filter) => admin(`/rest/v1/${table}?${filter}`);

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  try {
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const PAGE = `http://127.0.0.1:${server.address().port}/tests/e2e/blank.html`;

const browser = await chromium.launch();
const users = [];

async function newUser() {
  const user = await admin('/auth/v1/admin/users', {
    method: 'POST', body: JSON.stringify({ email: `e2e-${randomUUID()}@example.test`, password: PASSWORD, email_confirm: true }),
  });
  users.push(user.id);
  return user;
}

async function openPage(context) {
  const page = await context.newPage();
  page.on('pageerror', (err) => { console.error('page error:', err); process.exitCode = 1; });
  await page.goto(PAGE);
  await page.waitForFunction(() => globalThis.app);
  return page;
}

/** A signed-in browser with its first load finished. */
async function newDevice(user) {
  const context = await browser.newContext();
  const page = await openPage(context);
  await page.evaluate(async ([email, password]) => {
    const { error } = await app.remote.client().auth.signInWithPassword({ email, password });
    if (error) throw error;
    const { user: { id } } = await app.remote.getSession();
    await app.sync.startSync(id);
  }, [user.email, PASSWORD]);
  await settled(page);
  return { context, page };
}

/** Nothing left to send. Looks at the outbox itself, because the status follows a write a moment later. */
async function settled(page) {
  const deadline = Date.now() + 30000;
  for (;;) {
    const now = await page.evaluate(async () => ({ outbox: await app.getDb().outbox.toArray(), status: app.status }));
    if (!now.outbox.length && now.status.state === 'synced' && now.status.queued === 0) return;
    if (Date.now() > deadline) throw new Error(`Never settled: ${JSON.stringify(now).slice(0, 800)}`);
    await page.waitForTimeout(100);
  }
}
const state = (page, wanted) => page.waitForFunction((s) => app.status.state === s, wanted, { timeout: 30000 });
const syncNow = (page) => page.evaluate(() => app.sync.syncNow());
const save = (page, table, row) => page.evaluate(([t, r]) => app.repo.save(t, r), [table, row]);
const get = (page, table, id) => page.evaluate(([t, i]) => app.repo.get(t, i), [table, id]);
const list = (page, table, query) => page.evaluate(([t, q]) => app.repo.list(t, q), [table, query]);

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(err.message + '\n' + err.stack).split('\n').slice(0, 12).join('\n     ')}`);
  }
}

const sid = await newUser();
let a;
let b;

try {
  await check('first sign-in seeds once; a second device gets the same rows', async () => {
    a = await newDevice(sid);
    b = await newDevice(sid);
    for (const { page } of [a, b]) {
      assert.equal((await list(page, 'goals')).length, 6);
      assert.equal((await list(page, 'habits')).length, 8);
    }
    assert.equal((await inDb('quick_meals', `user_id=eq.${sid.id}&select=id`)).length, 12);
    assert.equal((await inDb('settings', `user_id=eq.${sid.id}&select=id`)).length, 1);
  });

  await check('a row created offline reaches Postgres after reconnecting', async () => {
    await a.context.setOffline(true);
    const row = await save(a.page, 'meditation_sessions', { date: '2026-12-24', kind: 'morning_meditation', minutes: '25' });
    await state(a.page, 'offline');
    assert.equal(await a.page.evaluate(() => app.status.queued), 2, 'the session and the habit it ticks');
    assert.equal((await inDb('meditation_sessions', `id=eq.${row.id}`)).length, 0);
    await a.context.setOffline(false);
    await settled(a.page);
    const [stored] = await inDb('meditation_sessions', `id=eq.${row.id}`);
    assert.equal(stored.minutes, 25);
    assert.equal(stored.user_id, sid.id);
  });

  await check('realtime brings a change to the other device without asking', async () => {
    // Give the subscription time to be confirmed after sign-in.
    await b.page.waitForTimeout(2000);
    const row = await save(a.page, 'journal_entries', { date: '2026-12-24', body: 'from the laptop', mood: 4 });
    await b.page.evaluate((id) => new Promise((resolve) => {
      app.repo.subscribe(['journal_entries'], async () => { if (await app.repo.get('journal_entries', id)) resolve(); });
    }), row.id);
  });

  await check('last edit wins even when the older edit arrives last', async () => {
    const row = await save(a.page, 'companies', { name: 'LWW Robotics', notes: 'original' });
    await settled(a.page);
    await syncNow(b.page);
    await a.context.setOffline(true);
    await save(a.page, 'companies', { id: row.id, notes: 'older edit' });
    await a.page.waitForTimeout(50);
    await save(b.page, 'companies', { id: row.id, notes: 'newer edit' });
    await syncNow(b.page);
    await a.context.setOffline(false);
    await settled(a.page);
    await syncNow(b.page);
    assert.equal((await inDb('companies', `id=eq.${row.id}`))[0].notes, 'newer edit');
    assert.equal((await get(a.page, 'companies', row.id)).notes, 'newer edit');
    assert.equal((await get(b.page, 'companies', row.id)).notes, 'newer edit');
  });

  await check('the same habit checked on two offline devices becomes one row', async () => {
    const [habit] = await list(a.page, 'habits');
    await a.context.setOffline(true);
    await b.context.setOffline(true);
    await a.page.evaluate((id) => app.repo.checkHabit(id, '2026-12-23', 1), habit.id);
    await b.page.evaluate((id) => app.repo.checkHabit(id, '2026-12-23', 2), habit.id);
    await a.context.setOffline(false);
    await settled(a.page);
    await b.context.setOffline(false);
    await settled(b.page);
    const rows = await inDb('habit_checks', `habit_id=eq.${habit.id}&date=eq.2026-12-23`);
    assert.deepEqual(rows.map((r) => r.count), [2]);
    await b.page.evaluate((id) => app.repo.checkHabit(id, '2026-12-23', 0), habit.id);
    assert.equal((await list(b.page, 'habit_checks', { where: { habit_id: habit.id } })).length, 0);
    await b.page.evaluate((id) => app.repo.checkHabit(id, '2026-12-23', 1), habit.id);
    assert.equal((await list(b.page, 'habit_checks', { where: { habit_id: habit.id } })).length, 1);
    await settled(b.page);
  });

  await check('a refused row is set aside with an error while the rest sync, then recovers', async () => {
    const rows = await a.page.evaluate(() => app.repo.saveMany('meals', Array.from({ length: 7 }, (_, i) => (
      { date: '2026-12-24', slot: i === 3 ? 'brunch' : 'lunch', description: `meal ${i}`, protein_g: 10 }))));
    await syncNow(a.page);
    const status = await a.page.evaluate(() => app.status);
    assert.equal(status.state, 'error');
    assert.equal(status.errors.length, 1);
    assert.equal(status.errors[0].id, rows[3].id);
    const ids = rows.map((r) => r.id).join();
    assert.equal((await inDb('meals', `id=in.(${ids})`)).length, 6);
    await save(a.page, 'meals', { id: rows[3].id, slot: 'dinner' });
    await settled(a.page);
    assert.equal((await inDb('meals', `id=in.(${ids})`)).length, 7);
    const bad = await save(a.page, 'meals', { date: '2026-12-24', slot: 'brunch' });
    await syncNow(a.page);
    await a.page.evaluate(() => app.sync.discardFailed(app.status.errors[0].seq));
    await settled(a.page);
    assert.equal(await get(a.page, 'meals', bad.id), undefined);
  });

  await check('a write made while its row is being pushed is not lost', async () => {
    const row = await save(a.page, 'bikes', { model: 'Domane', notes: undefined, link: 'v1' });
    await a.page.route('**/rest/v1/bikes*', async (route) => {
      const response = await route.fetch();
      await save(a.page, 'bikes', { id: row.id, link: 'v2' });
      await route.fulfill({ response });
    }, { times: 1 });
    await syncNow(a.page);
    await settled(a.page);
    assert.equal((await get(a.page, 'bikes', row.id)).link, 'v2');
    assert.equal((await inDb('bikes', `id=eq.${row.id}`))[0].link, 'v2');
  });

  const offerId = randomUUID();
  let applicationId;
  await check('sealed: gated saves throw, and off-diet quick meals throw', async () => {
    const codes = await a.page.evaluate(async () => {
      const code = (table, row) => app.repo.save(table, row).then(() => null, (e) => e.code);
      const [goal] = await app.repo.list('savings_goals', { where: { key: 'bike' } });
      const custom = await app.repo.save('savings_goals', { title: 'Laptop', key: 'laptop' });
      return [await code('runs', { date: '2026-12-24' }), await code('quick_meals', { name: 'Chicken wrap' }),
        await code('savings_contributions', { savings_goal_id: goal.id, date: '2026-12-24', amount: 5 }),
        await code('savings_contributions', { savings_goal_id: custom.id, date: '2026-12-24', amount: 5 })];
    });
    assert.deepEqual(codes, ['GATE_SEALED', 'DIET_FORBIDDEN', 'GATE_SEALED', null]);
    await settled(a.page);
  });

  await check('confirming offline unlocks at once; the offer, letter, and plan sync in order', async () => {
    const application = await save(a.page, 'applications', { role: 'Controls engineer', status: 'interview' });
    applicationId = application.id;
    await settled(a.page);
    await a.context.setOffline(true);
    const local = await a.page.evaluate(async ([id, appId]) => {
      const { path } = await app.repo.saveOfferFile(id, new File(['%PDF-1.4 test'], 'Offer létter #1.pdf', { type: 'application/pdf' }));
      await app.repo.confirmOffer({ offer: { id, company: 'Humanoid', role: 'Engineer', start_date: '2027-02-01', salary_amount: '150000', salary_period: 'year', letter_path: path, extraction_method: 'manual' }, applicationId: appId });
      const race = await app.repo.first('races');
      await app.repo.saveMany('run_plan_sessions', Array.from({ length: 60 }, (_, i) => ({ race_id: race.id, date: `2027-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, '0')}`, week_no: 1, kind: 'easy', target_km: 5 })));
      const gate = await app.repo.gateState();
      return { open: gate.open, offer: gate.offer.id, active: gate.goals.filter((g) => g.status === 'active').length, fund: (await app.repo.first('savings_goals', { key: 'ebc' })).start_funding_on };
    }, [offerId, applicationId]);
    assert.deepEqual(local, { open: true, offer: offerId, active: 6, fund: '2027-02-15' });
    assert.equal((await inDb('offers', `id=eq.${offerId}`)).length, 0);
    await a.context.setOffline(false);
    await settled(a.page);
    const [offer] = await inDb('offers', `id=eq.${offerId}`);
    assert.ok(offer.confirmed_at);
    assert.equal((await inDb('run_plan_sessions', `user_id=eq.${sid.id}&select=id`)).length, 60);
    assert.equal((await inDb('goals', `user_id=eq.${sid.id}&status=eq.active`)).length, 6);
    assert.equal((await inDb('applications', `id=eq.${applicationId}`))[0].status, 'offer');
    assert.equal((await list(a.page, 'application_events', { where: { application_id: applicationId } })).length, 1);
    assert.equal((await inDb('gate_events', `user_id=eq.${sid.id}`)).length, 1);
    const url = await a.page.evaluate((path) => app.remote.client().storage.from('offer-letters').createSignedUrl(path, 60), offer.letter_path);
    assert.equal(await (await fetch(url.data.signedUrl)).text(), '%PDF-1.4 test');
  });

  await check('the other device unlocks too, and its stale goal edit does not re-seal anything', async () => {
    await syncNow(b.page);
    assert.equal((await b.page.evaluate(() => app.repo.gateState())).open, true);
    // A device that has not heard of the unlock edits a goal and sends its whole row.
    await b.page.evaluate(async () => {
      const goal = await app.repo.first('goals', { key: 'ebc' });
      await app.getDb().goals.update(goal.id, { status: 'sealed', unlocked_at: null });
      await app.repo.save('goals', { id: goal.id, description: 'edited' });
    });
    await syncNow(b.page);
    const [goal] = await inDb('goals', `user_id=eq.${sid.id}&key=eq.ebc`);
    assert.deepEqual([goal.status, goal.description], ['active', 'edited']);
  });

  await check('revoking re-seals everywhere, keeps logs, and old logs can still be edited', async () => {
    const run = await save(a.page, 'runs', { date: '2026-12-24', distance_km: 5, duration_s: 1500 });
    await settled(a.page);
    assert.equal((await inDb('runs', `id=eq.${run.id}`))[0].pace_s_per_km, 300);
    await a.page.evaluate((id) => app.repo.revokeOffer(id), offerId);
    assert.equal((await a.page.evaluate(() => app.repo.gateState())).open, false);
    await save(a.page, 'runs', { id: run.id, notes: 'after revoke' });
    await settled(a.page);
    await syncNow(b.page);
    const gate = await b.page.evaluate(() => app.repo.gateState());
    assert.equal(gate.open, false);
    assert.equal(gate.goals.filter((g) => g.status === 'sealed').length, 3);
    assert.equal((await get(b.page, 'runs', run.id)).notes, 'after revoke');
    assert.equal((await inDb('gate_events', `user_id=eq.${sid.id}&event=eq.offer_revoked`)).length, 1);
  });

  await check('manual unlock on and off', async () => {
    await a.page.evaluate(() => app.repo.setManualUnlock(true));
    await settled(a.page);
    assert.equal((await inDb('settings', `user_id=eq.${sid.id}`))[0].manual_unlock, true);
    await a.page.evaluate(() => app.repo.setManualUnlock(false));
    await settled(a.page);
    assert.equal((await inDb('goals', `user_id=eq.${sid.id}&status=eq.sealed`)).length, 3);
  });

  await check('a refused confirm holds its plan, lets other rows through, and can be fixed or discarded', async () => {
    const id = randomUUID();
    const confirm = (period) => a.page.evaluate(([offer]) => app.repo.confirmOffer({ offer }), [{ id, company: 'Acme', salary_period: period }]);
    await confirm('fortnight');
    const session = await a.page.evaluate(async () => {
      const race = await app.repo.first('races');
      return app.repo.save('run_plan_sessions', { race_id: race.id, date: '2027-09-01', week_no: 1, kind: 'easy' });
    });
    const water = await save(a.page, 'water_logs', { date: '2026-12-24', ml: 500 });
    await syncNow(a.page);
    let status = await a.page.evaluate(() => app.status);
    assert.equal(status.state, 'error');
    assert.match(status.errors[0].message, /Confirming the offer was refused/);
    assert.equal(status.errors.length, 1);
    assert.equal(status.queued, 1);
    assert.equal((await inDb('water_logs', `id=eq.${water.id}`)).length, 1);
    await confirm('year');
    await settled(a.page);
    assert.equal((await inDb('run_plan_sessions', `id=eq.${session.id}`)).length, 1);
    await a.page.evaluate((offer) => app.repo.revokeOffer(offer), id);
    await settled(a.page);

    const second = randomUUID();
    await a.page.evaluate((offer) => app.repo.confirmOffer({ offer }), { id: second, salary_period: 'fortnight' });
    const plan = await a.page.evaluate(async () => {
      const race = await app.repo.first('races');
      return app.repo.save('run_plan_sessions', { race_id: race.id, date: '2027-09-02', week_no: 1, kind: 'easy' });
    });
    await syncNow(a.page);
    status = await a.page.evaluate(() => app.status);
    await a.page.evaluate((seq) => app.sync.discardFailed(seq), status.errors[0].seq);
    await settled(a.page);
    assert.equal((await a.page.evaluate(() => app.repo.gateState())).open, false);
    assert.equal((await list(a.page, 'goals', { where: { status: 'sealed' } })).length, 3);
    assert.equal(await get(a.page, 'run_plan_sessions', plan.id), undefined);
    assert.equal(await get(a.page, 'offers', second), undefined);
  });

  await check('editing the details of a refused offer retries the confirmation', async () => {
    const id = randomUUID();
    await a.page.evaluate((offer) => app.repo.confirmOffer({ offer }), { id, company: 'Acme', salary_period: 'fortnight' });
    await syncNow(a.page);
    const [error] = await a.page.evaluate(() => app.status.errors);
    assert.equal(error.rpc, 'confirm_offer');
    await save(a.page, 'offers', { id, salary_period: 'year', start_date: '2027-02-01' });
    await settled(a.page);
    const [offer] = await inDb('offers', `id=eq.${id}`);
    assert.ok(offer.confirmed_at, 'the server has the offer as confirmed');
    assert.equal(offer.start_date, '2027-02-01');
    assert.equal((await inDb('goals', `user_id=eq.${sid.id}&status=eq.sealed`)).length, 0);
    await a.page.evaluate((offerId) => app.repo.revokeOffer(offerId), id);
    await settled(a.page);
  });

  await check('a replaced letter leaves Storage, also when offline; a confirmed one stays', async () => {
    const id = randomUUID();
    const keep = (name) => a.page.evaluate(async ([offerId, n]) => (await app.repo.saveOfferFile(offerId, new File(['%PDF-1.4 test'], n, { type: 'application/pdf' }))).path, [id, name]);
    const discard = (path) => a.page.evaluate((p) => app.repo.discardOfferFile(p), path);
    const stored = async () => (await admin('/storage/v1/object/list/offer-letters', { method: 'POST', body: JSON.stringify({ prefix: `${sid.id}/${id}`, limit: 10 }) })).map((f) => f.name).sort();
    const first = await keep('first.pdf');
    const second = await keep('second.pdf');
    await syncNow(a.page);
    await settled(a.page);
    assert.deepEqual(await stored(), ['first.pdf', 'second.pdf']);

    await a.context.setOffline(true);
    assert.equal(await discard(first), true);
    assert.equal(await a.page.evaluate((p) => app.repo.offerFileUrl(p), first), null);
    await a.context.setOffline(false);
    await settled(a.page);
    assert.deepEqual(await stored(), ['second.pdf']);

    // Discarded while the upload is on its way.
    const third = await keep('third.pdf');
    await a.page.route('**/storage/v1/object/offer-letters/**', async (route) => { await new Promise((r) => { setTimeout(r, 600); }); await route.continue(); });
    const syncing = syncNow(a.page);
    await a.page.waitForTimeout(300);
    await discard(third);
    await syncing;
    await a.page.unroute('**/storage/v1/object/offer-letters/**');
    await settled(a.page);
    assert.deepEqual(await stored(), ['second.pdf']);

    await a.page.evaluate((offer) => app.repo.confirmOffer({ offer }), { id, company: 'Acme', salary_period: 'year', letter_path: second });
    assert.equal(await discard(second), false);
    await settled(a.page);
    assert.deepEqual(await stored(), ['second.pdf']);
    await a.page.evaluate((offerId) => app.repo.revokeOffer(offerId), id);
    await settled(a.page);
    assert.equal(await discard(second), false);
  });

  await check('a full disk is explained and leaves nothing half-saved', async () => {
    const message = await a.page.evaluate(async () => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = () => { throw new DOMException('Encountered full disk', 'QuotaExceededError'); };
      try { await app.repo.save('water_logs', { date: '2026-12-24', ml: 7777 }); return 'saved'; } catch (err) { return err.message; } finally { IDBObjectStore.prototype.put = put; }
    });
    assert.match(message, /out of storage/);
    assert.equal((await list(a.page, 'water_logs', { where: { ml: 7777 } })).length, 0);
    assert.equal(await a.page.evaluate(() => app.getDb().outbox.count()), 0);
  });

  await check('removing a workout removes its sets; restoring it brings them back', async () => {
    const workout = await save(a.page, 'workouts', { date: '2026-12-24' });
    const sets = await a.page.evaluate((id) => app.repo.saveMany('workout_sets', [1, 2].map((n) => ({ workout_id: id, exercise: 'Squat', set_no: n, reps: 5 }))), workout.id);
    await a.page.evaluate((id) => app.repo.remove('workouts', id), workout.id);
    assert.equal(await get(a.page, 'workout_sets', sets[0].id), undefined);
    await save(a.page, 'workouts', { id: workout.id, deleted_at: null });
    assert.ok(await get(a.page, 'workout_sets', sets[0].id));
    await settled(a.page);
    assert.equal((await inDb('workout_sets', `workout_id=eq.${workout.id}&deleted_at=is.null`)).length, 2);
  });

  await check('more than 1000 changed rows are pulled in full', async () => {
    const rows = Array.from({ length: 2300 }, (_, i) => ({ user_id: sid.id, date: '2026-01-01', ml: i }));
    await admin('/rest/v1/water_logs', { method: 'POST', body: JSON.stringify(rows), headers: { Prefer: 'return=minimal' } });
    await syncNow(b.page);
    assert.equal((await list(b.page, 'water_logs', { from: '2026-01-01', to: '2026-01-01' })).length, 2300);
  });

  await check('export, then import into the same account and into a new one', async () => {
    await syncNow(a.page);
    const file = await a.page.evaluate(() => app.repo.exportJson());
    const [company] = file.tables.companies;
    await save(a.page, 'companies', { id: company.id, notes: 'changed after the export' });
    await a.page.evaluate((id) => app.repo.remove('meals', id), file.tables.meals.find((m) => !m.deleted_at).id);
    await settled(a.page);
    const preview = await a.page.evaluate((f) => app.repo.previewImport(f), file);
    assert.equal(preview.counts.goals, 6);
    await a.page.evaluate((f) => app.repo.importJson(f), file);
    await settled(a.page);
    assert.equal((await inDb('companies', `id=eq.${company.id}`))[0].notes, company.notes);
    const live = file.tables.meals.filter((m) => !m.deleted_at).length;
    assert.equal((await inDb('meals', `user_id=eq.${sid.id}&deleted_at=is.null`)).length, live);

    const other = await newUser();
    const c = await newDevice(other);
    await c.page.evaluate((f) => app.repo.importJson(f), file);
    await syncNow(c.page);
    const status = await c.page.evaluate(() => app.status);
    assert.equal((await inDb('water_logs', `user_id=eq.${other.id}&select=id&limit=1&offset=${file.tables.water_logs.length - 1}`)).length, 1);
    assert.equal((await inDb('goals', `user_id=eq.${other.id}`)).length, 6);
    // The offers in the file are revoked, so the server refuses its gated logs in a fresh account.
    assert.ok(status.errors.every((e) => /sealed/.test(e.message)), JSON.stringify(status.errors.slice(0, 3)));
    await c.context.close();
  });

  await check('an expired sign-in says so, keeps the change, and recovers', async () => {
    await b.page.evaluate(async () => {
      await app.remote.client().auth.signOut({ scope: 'local' });
    });
    const row = await save(b.page, 'water_logs', { date: '2026-12-24', ml: 111 });
    await syncNow(b.page);
    const status = await b.page.evaluate(() => app.status);
    assert.equal(status.state, 'error');
    assert.match(status.errors[0].message, /sign-in has expired/);
    assert.equal(status.queued, 1);
    await b.page.evaluate(([email, password]) => app.remote.client().auth.signInWithPassword({ email, password }), [sid.email, PASSWORD]);
    await settled(b.page);
    assert.equal((await inDb('water_logs', `id=eq.${row.id}`)).length, 1);
  });

  await check('two tabs share data and do not push twice', async () => {
    const second = await openPage(a.context);
    await second.evaluate(async () => { await app.sync.startSync((await app.remote.getSession()).user.id); });
    await second.evaluate(() => { app.repo.subscribe(['sleep_logs'], () => { app.changes++; }); });
    let posts = 0;
    a.context.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/rest/v1/sleep_logs')) posts++; });
    const row = await save(a.page, 'sleep_logs', { date: '2026-12-24', hours: 7.5 });
    await second.waitForFunction(() => app.changes > 0, null, { timeout: 2000 });
    assert.equal((await get(second, 'sleep_logs', row.id)).hours, 7.5);
    await Promise.all([syncNow(a.page), syncNow(second)]);
    assert.equal(posts, 1);
    await second.close();
  });

  await check('starts from local data without a network, even with an expired token', async () => {
    await a.page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem('athlete-os-auth'));
      localStorage.setItem('athlete-os-auth', JSON.stringify({ ...session, expires_at: 1000 }));
    });
    await a.context.route(`${API_URL}/**`, (route) => route.abort());
    await a.page.close();
    a.page = await openPage(a.context);
    const result = await a.page.evaluate(async () => {
      const started = performance.now();
      let signedOut = false;
      app.remote.onAuthChange((session) => { signedOut ||= !session; });
      const session = await app.remote.getSession();
      await app.sync.startSync(session.user.id);
      const goals = await app.repo.list('goals');
      const ms = performance.now() - started;
      await app.repo.save('water_logs', { date: '2026-12-24', ml: 222 });
      await new Promise((resolve) => { setTimeout(resolve, 3000); });
      return { goals: goals.length, ms, signedOut };
    });
    assert.equal(result.goals, 6);
    assert.equal(result.signedOut, false);
    assert.ok(result.ms < 1500, `took ${result.ms} ms`);
    await a.context.unroute(`${API_URL}/**`);
    await a.page.evaluate(() => dispatchEvent(new Event('online')));
    await settled(a.page);
    assert.equal((await inDb('water_logs', `user_id=eq.${sid.id}&ml=eq.222&date=eq.2026-12-24`)).length, 1);
  });

  await check('another account on the same browser sees and sends nothing of the first', async () => {
    await a.context.setOffline(true);
    const row = await save(a.page, 'water_logs', { date: '2026-12-24', ml: 333 });
    await a.context.setOffline(false);
    await a.page.evaluate(() => app.sync.stopSync());
    const other = await newUser();
    await a.page.evaluate(async ([email, password]) => {
      await app.remote.signOut();
      await app.remote.client().auth.signInWithPassword({ email, password });
      await app.sync.startSync((await app.remote.getSession()).user.id);
    }, [other.email, PASSWORD]);
    await settled(a.page);
    assert.equal((await list(a.page, 'water_logs')).length, 0);
    assert.equal((await list(a.page, 'goals')).length, 6);
    await a.page.evaluate(async ([email, password, id]) => {
      await app.sync.stopSync();
      await app.remote.client().auth.signInWithPassword({ email, password });
      await app.sync.startSync(id);
    }, [sid.email, PASSWORD, sid.id]);
    await settled(a.page);
    assert.equal((await inDb('water_logs', `id=eq.${row.id}`)).length, 1);
  });

  await check('reset clears and reloads, keeping what was not sent', async () => {
    await a.context.setOffline(true);
    const row = await save(a.page, 'water_logs', { date: '2026-12-24', ml: 444 });
    await a.page.evaluate(() => app.repo.resetLocal());
    assert.equal((await list(a.page, 'goals')).length, 0);
    assert.ok(await get(a.page, 'water_logs', row.id));
    await a.context.setOffline(false);
    await settled(a.page);
    assert.equal((await list(a.page, 'goals')).length, 6);
    assert.equal((await inDb('water_logs', `id=eq.${row.id}`)).length, 1);
  });
} finally {
  await browser.close();
  server.close();
  for (const id of users) await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }).catch((err) => console.error(`Could not remove test user: ${err.message}`));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
