/** Reads Hevy and writes workouts, sets and measurements. */
import { ProviderError, request } from './http.js';
import { hevyBody, hevyWorkout } from './map.js';
import { planBody, planHevy } from './plan.js';
import { addDays, deterministicId, editStamp } from './ids.js';
import { inList } from './db.js';

const PAGE_SIZE = 10; // Hevy's maximum
const OVERLAP_MS = 10 * 60000;
const MAX_BODY_PAGES = 5;

/** @param {{ baseUrl: string, apiKey: string }} o */
export function hevyClient({ baseUrl, apiKey }) {
  const get = async (path, params = {}) => {
    const res = await request('Hevy', `${baseUrl}${path}?${new URLSearchParams(params)}`, { headers: { 'api-key': apiKey, Accept: 'application/json' } });
    if (res.ok) return res.body ?? {};
    if (res.status === 401 || res.status === 403) {
      throw new ProviderError('key_rejected', 'Hevy did not accept the key. Check that Hevy Pro is active, copy a new key and connect again.', { needsAction: true });
    }
    if (res.status === 404) return null; // a page past the end
    throw new ProviderError('unexpected', `Hevy answered with an error (${res.status}). The next sync tries again.`);
  };
  const page = (path, params) => get(path, { pageSize: String(PAGE_SIZE), ...params, page: String(params.page) });
  return {
    user: () => get('/v1/user/info'),
    workouts: (n) => page('/v1/workouts', { page: n }),
    events: (n, since) => page('/v1/workouts/events', { page: n, since }),
    measurements: (n) => page('/v1/body_measurements', { page: n }),
  };
}

/**
 * One call's share of the work. The first import walks every page of workouts; after that only changes since
 * the last sync are read. cursor: { page, started } while importing or part way through the changes, { since } once done.
 * @param {{ db: object, client: ReturnType<typeof hevyClient>, cursor: object, settings: object, googleStamps: object,
 *   deadline: number, save: (cursor: object) => Promise<void>, now?: () => number }} o
 * @returns {Promise<{ more: boolean, changed: boolean }>}
 */
export async function syncHevy({ db, client, cursor, settings, googleStamps, deadline, save, now = Date.now }) {
  let state = { links: {}, filled: {}, ...cursor };
  let changed = false;
  state.page ??= 1;
  state.started ??= new Date(now()).toISOString();
  for (;;) {
    if (now() > deadline) { await save(state); return { more: true, changed }; }
    const body = state.since ? await client.events(state.page, state.since) : await client.workouts(state.page);
    const events = state.since ? body?.events ?? [] : (body?.workouts ?? []).map((workout) => ({ type: 'updated', workout }));
    const done = await applyEvents({ db, events, settings, googleStamps, links: state.links });
    changed ||= done.changed;
    state = { ...state, links: done.links };
    if (!events.length || state.page >= (body?.page_count ?? 1)) break;
    state.page += 1;
    await save(state);
  }
  const body = await syncBody({ db, client, filled: state.filled, all: !state.since, deadline, now });
  // Reading again from a little before this sync began catches a workout saved while it ran.
  const { page: _page, started, ...rest } = state;
  await save({ ...rest, filled: body.filled, since: new Date(Date.parse(started) - OVERLAP_MS).toISOString() });
  return { more: false, changed: changed || body.changed };
}

async function applyEvents({ db, events, settings, googleStamps, links }) {
  const candidates = events.filter((e) => e.type === 'updated').map((e) => hevyWorkout(db.userId, e.workout, settings)).filter(Boolean);
  let changed = false;
  if (candidates.length) {
    const dates = candidates.map((c) => c.row.date).sort();
    const ids = candidates.map((c) => c.id);
    const [rows, sets] = await Promise.all([
      db.between('workouts', addDays(dates[0], -1), addDays(dates.at(-1), 1), ids),
      db.select('workout_sets', { workout_id: inList(ids) }),
    ]);
    const plan = planHevy({ candidates, rows, sets, links, googleStamps });
    links = plan.links;
    // A workout edited in the app between the read and this write comes back with its own edit time: leave its sets too.
    const saved = await db.upsert('workouts', plan.workouts);
    const lost = new Set(saved.filter((s) => Date.parse(s.edited_at) > Date.parse(candidates.find((c) => c.id === s.id).stamp)).map((s) => s.id));
    const setsToSave = plan.sets.filter((s) => !lost.has(s.workout_id));
    await db.upsert('workout_sets', setsToSave);
    const gone = sets.filter((s) => plan.removeSets.includes(s.id) && !lost.has(s.workout_id));
    const stampOf = new Map(candidates.map((c) => [c.id, c.stamp]));
    for (const set of gone) await db.patch('workout_sets', { id: `eq.${set.id}` }, { deleted_at: new Date().toISOString(), edited_at: later(stampOf.get(set.workout_id), set.edited_at) });
    await db.removeUnedited('workouts', plan.remove);
    changed = saved.length + setsToSave.length + gone.length + plan.remove.length > 0;
  }
  for (const event of events.filter((e) => e.type === 'deleted' && e.id)) changed = await removeWorkout(db, event) || changed;
  return { links, changed };
}

const later = (a, b) => (Date.parse(a) > Date.parse(b) ? a : b);

/** Deleted in Hevy: deleted here too, unless Sid edited it after that. */
async function removeWorkout(db, { id: externalId, deleted_at }) {
  const id = deterministicId(db.userId, 'workouts', 'hevy', externalId);
  const stamp = editStamp(deleted_at ?? new Date().toISOString());
  const [row] = await db.patch('workouts', { id: `eq.${id}`, deleted_at: 'is.null', edited_at: `lte.${stamp}` }, { deleted_at: stamp, edited_at: stamp });
  if (row) await db.patch('workout_sets', { workout_id: `eq.${id}`, deleted_at: 'is.null' }, { deleted_at: stamp });
  return Boolean(row);
}

/**
 * Hevy lists measurements without a change time, so after the first import only the newest pages are read,
 * until one of them brings nothing new.
 */
async function syncBody({ db, client, filled, all, deadline, now }) {
  let changed = false;
  const first = await client.measurements(1);
  const list = first?.body_measurements ?? [];
  const count = first?.page_count ?? 1;
  const oldestFirst = list.length > 1 && list[0].date < list.at(-1).date;
  const order = Array.from({ length: count }, (_, i) => (oldestFirst ? count - i : i + 1));
  for (const n of all ? order : order.slice(0, MAX_BODY_PAGES)) {
    const body = n === 1 ? first : await client.measurements(n);
    const days = (body?.body_measurements ?? []).map(hevyBody).filter(Boolean);
    if (!days.length) break;
    const rows = await db.select('body_metrics', { date: inList(days.map((d) => d.date)) });
    const plan = planBody({ userId: db.userId, provider: 'hevy', days, rows, filled });
    filled = plan.filled;
    const moved = await applyBody(db, plan);
    changed ||= moved;
    if ((!moved && !all) || now() > deadline + 10_000) break;
  }
  return { filled, changed };
}

/** @returns {Promise<boolean>} whether anything changed */
export async function applyBody(db, plan) {
  await db.upsert('body_metrics', plan.upsert);
  for (const { row, values } of plan.patch) await db.patchUnedited('body_metrics', row, values);
  await db.removeUnedited('body_metrics', plan.remove);
  return plan.upsert.length + plan.patch.length + plan.remove.length > 0;
}
