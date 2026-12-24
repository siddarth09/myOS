import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STALE, afterFilter, goalPatches, nextCursor, nextEditedAt, pendingKeys, planBatches, planSteps, pullStart,
  shouldApplyRemote, timestampMicros,
} from '../../js/db/sync-core.js';
import { backoffMs, classifyError } from '../../js/db/errors.js';

let seq = 0;
const row = (table, id, extra = {}) => (
  { seq: ++seq, table, id, op: 'upsert', row: { id, v: seq }, isNew: false, omit: [], status: 'pending', ...extra }
);
const confirm = (id = 'o1', extra = {}) => (
  { seq: ++seq, op: 'rpc', rpc: { name: 'confirm_offer', args: { p_offer: { id } } }, touches: [{ table: 'offers', id }], undo: [], status: 'pending', ...extra }
);
const revoke = (id = 'o1') => ({ seq: ++seq, op: 'rpc', rpc: { name: 'revoke_offer', args: { p_offer_id: id } }, touches: [], undo: [], status: 'pending' });
const shape = (steps) => steps.map((s) => (s.type === 'rpc' ? s.entry.rpc.name : s.rows.map((r) => `${r.table}/${r.id}`)));

test('a row written twice is sent once, as its latest version', () => {
  const entries = [row('habits', 'a', { isNew: true }), row('habits', 'b'), row('habits', 'a')];
  const [step] = planSteps(entries);
  assert.equal(step.rows.length, 2);
  assert.deepEqual(step.rows[0].seqs, [entries[0].seq, entries[2].seq]);
  assert.equal(step.rows[0].row.v, entries[2].row.v);
  assert.equal(step.rows[0].isNew, true);
});

test('an RPC-owned column is omitted only if no queued edit changed it', () => {
  const [step] = planSteps([row('goals', 'g', { omit: ['status', 'unlocked_at'] }), row('goals', 'g', { omit: ['unlocked_at'] })]);
  assert.deepEqual(step.rows[0].omit, ['unlocked_at']);
});

test('RPCs are barriers: rows do not cross or coalesce over them', () => {
  const steps = planSteps([row('goals', 'g'), confirm(), row('runs', 'r', { isNew: true }), row('goals', 'g'), revoke(), row('meals', 'm')]);
  assert.deepEqual(shape(steps), [['goals/g'], 'confirm_offer', ['runs/r', 'goals/g'], 'revoke_offer', ['meals/m']]);
});

test('after a failed confirm, gated inserts and its revoke wait while the rest carries on', () => {
  const steps = planSteps([
    row('meals', 'm1'), confirm('o1', { status: 'failed' }), row('runs', 'new', { isNew: true }), row('runs', 'old'), row('meals', 'm2'),
    row('runs', 'open', { isNew: true, needsGate: false }), revoke('o1'), row('runs', 'new'), revoke('o2'),
  ]);
  assert.deepEqual(shape(steps), [['meals/m1', 'runs/old', 'meals/m2', 'runs/open'], 'revoke_offer']);
  assert.equal(steps[1].entry.rpc.args.p_offer_id, 'o2');
});

test('failed rows are skipped', () => {
  assert.deepEqual(planSteps([row('meals', 'a', { status: 'failed' })]), []);
});

test('batches follow foreign-key order, share one column set, and are capped', () => {
  const rows = [
    row('workout_sets', 's'), row('workouts', 'w'), { ...row('workouts', 'x'), row: { id: 'x', notes: 'n' } },
    ...Array.from({ length: 5 }, (_, i) => row('meals', `m${i}`)),
  ];
  const batches = planBatches(rows, 2);
  assert.deepEqual(batches.map((b) => `${b.table}:${b.items.length}`),
    ['workouts:1', 'workouts:1', 'workout_sets:1', 'meals:2', 'meals:2', 'meals:1']);
});

test('generated, local-only and server-owned columns are not sent', () => {
  const entry = { ...row('runs', 'r'), row: { id: 'r', distance_km: 5, pace_s_per_km: 300, _draft: 1, updated_at: 'x', kind: undefined } };
  assert.deepEqual(planBatches([entry])[0].items[0].wire, { id: 'r', distance_km: 5 });
});

test('timestamps compare to the microsecond in any format', () => {
  assert.ok(timestampMicros('2026-12-24T10:00:00.12+00:00') < timestampMicros('2026-12-24T10:00:00.123+00:00'));
  assert.ok(timestampMicros('2026-12-24T10:00:00.123456+00:00') < timestampMicros('2026-12-24T10:00:00.123457+00:00'));
  assert.equal(timestampMicros('2026-12-24T10:00:00+00:00'), timestampMicros('2026-12-24T10:00:00.000Z'));
});

test('merge: pending local rows are kept; otherwise the newer server version wins', () => {
  const local = { updated_at: '2026-12-24T10:00:00.5Z' };
  const newer = { updated_at: '2026-12-24T10:00:01+00:00' };
  assert.equal(shouldApplyRemote(local, newer, true), false);
  assert.equal(shouldApplyRemote(local, newer, false), true);
  assert.equal(shouldApplyRemote(newer, local, false), false);
  assert.equal(shouldApplyRemote(newer, newer, false), false);
  assert.equal(shouldApplyRemote(undefined, local, false), true);
  assert.equal(shouldApplyRemote({ updated_at: STALE }, local, false), true);
});

test('pendingKeys includes the rows an RPC touched', () => {
  assert.deepEqual([...pendingKeys([row('meals', 'm'), confirm('o9')])], ['meals/m', 'offers/o9']);
});

test('the pull cursor re-reads a window until it has been stable for that long', () => {
  const last = { updated_at: '2026-12-24T10:00:00.123456+00:00', id: 'z' };
  assert.equal(pullStart(null, 60000), null);
  const c1 = nextCursor(null, last, 1000, 60000);
  assert.deepEqual(pullStart(c1, 60000), { at: '2026-12-24T09:59:00.123Z', id: null });
  const c2 = nextCursor(c1, last, 30000, 60000);
  assert.equal(c2.settled, false);
  const c3 = nextCursor(c2, last, 70000, 60000);
  assert.deepEqual(pullStart(c3, 60000), { at: last.updated_at, id: 'z' });
  assert.equal(nextCursor(c3, null, 80000, 60000), c3);
  assert.equal(nextCursor(c3, { ...last, id: 'zz' }, 80000, 60000).settled, false);
});

test('the keyset filter breaks updated_at ties by id', () => {
  assert.equal(afterFilter({ at: 'T', id: 'I' }), 'updated_at.gt."T",and(updated_at.eq."T",id.gt.I)');
  assert.equal(afterFilter({ at: 'T', id: null }), 'updated_at.gte."T"');
});

test('goals follow the gate, except done and ungated ones', () => {
  const goals = [
    { id: 1, gated_by_offer: true, status: 'sealed' }, { id: 2, gated_by_offer: true, status: 'done' },
    { id: 3, gated_by_offer: false, status: 'active' }, { id: 4, gated_by_offer: true, status: 'active' },
    { id: 5, gated_by_offer: true, status: 'paused' },
  ];
  assert.deepEqual(goalPatches(goals, true, 'T'), [{ id: 1, patch: { status: 'active', unlocked_at: 'T' } }]);
  assert.deepEqual(goalPatches(goals, false, 'T'), [{ id: 4, patch: { status: 'sealed' } }, { id: 5, patch: { status: 'sealed' } }]);
});

test('an edit is always later than the version it edits, even on a slow clock', () => {
  assert.equal(nextEditedAt({ edited_at: '2026-12-24T10:00:00.500Z' }, Date.parse('2026-12-24T09:00:00Z')), '2026-12-24T10:00:00.501Z');
  assert.equal(nextEditedAt(undefined, 5), '1970-01-01T00:00:00.005Z');
});

test('errors are sorted into retry, sign in again, and refuse', () => {
  assert.equal(classifyError({ message: 'TypeError: Failed to fetch' }, 0), 'transient');
  assert.equal(classifyError({}, 503), 'transient');
  assert.equal(classifyError({}, 429), 'transient');
  assert.equal(classifyError({ code: 'PGRST301' }, 401), 'auth');
  assert.equal(classifyError({ code: '42501' }, 403), 'permanent');
  assert.equal(classifyError({ code: 'P0001', hint: 'GATE_SEALED' }, 400), 'permanent');
});

test('backoff grows and is capped', () => {
  assert.equal(backoffMs(0, () => 0.5), 2000);
  assert.equal(backoffMs(3, () => 0.5), 16000);
  assert.equal(backoffMs(40, () => 0.5), 300000);
});
