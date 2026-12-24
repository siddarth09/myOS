import { test } from 'node:test';
import assert from 'node:assert/strict';
import { naturalId, normaliseRow, withDefaults } from '../../js/db/schema.js';
import { validateImport, rewriteImport, buildExport } from '../../js/db/transfer-core.js';
import { GATE_DEFAULTS, buildSeed } from '../../js/config.js';
import { checkFood } from '../../js/core/diet-guard.js';
import { TABLES } from '../../js/db/tables.js';
import { deterministicId, uuid } from '../../js/util/id.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

test('numeric columns become numbers; blanks become null; the rest is untouched', () => {
  const out = normaliseRow('transactions', { amount: '12.50', note: '42', kcal: '', count: 2.6, category_id: undefined });
  assert.deepEqual(out, { amount: 12.5, note: '42', kcal: null, count: 3 });
});

test('pace is computed locally like the generated column', () => {
  assert.equal(normaliseRow('runs', { distance_km: '5', duration_s: 1801 }).pace_s_per_km, 360.2);
  assert.equal(normaliseRow('runs', { distance_km: 0, duration_s: 1801 }).pace_s_per_km, null);
});

test('defaults fill missing and null values without sharing arrays', () => {
  const one = withDefaults('bikes', { model: 'X', currency: null });
  assert.equal(one.currency, 'USD');
  assert.notEqual(one.pros, withDefaults('bikes', {}).pros);
  assert.equal(withDefaults('habits', { active: false }).active, false);
});

test('natural keys give every device the same id', () => {
  const check = { habit_id: B, date: '2026-12-24' };
  assert.equal(naturalId(A, 'habit_checks', check), naturalId(A, 'habit_checks', { ...check, count: 3 }));
  assert.notEqual(naturalId(A, 'habit_checks', check), naturalId(B, 'habit_checks', check));
  assert.equal(naturalId(A, 'meals', check), null);
  assert.equal(naturalId(A, 'savings_goals', { title: 'Custom' }), null);
});

test('buildSeed: stable unique ids, correct gating, nothing off-diet', () => {
  const seed = buildSeed(A, '2026-12-24');
  assert.deepEqual(seed, buildSeed(A, '2026-12-24'));
  const rows = Object.values(seed).flat();
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.ok(rows.every((r) => r.user_id === A));
  assert.ok(Object.keys(seed).every((t) => TABLES.includes(t)));
  assert.equal(seed.settings[0].id, naturalId(A, 'settings', {}));
  for (const goal of seed.goals) {
    assert.equal(goal.id, naturalId(A, 'goals', goal));
    assert.equal(goal.gated_by_offer, GATE_DEFAULTS[goal.key]);
    assert.equal(goal.status, GATE_DEFAULTS[goal.key] ? 'sealed' : 'active');
  }
  assert.deepEqual(seed.goals.filter((g) => g.gated_by_offer).map((g) => g.key), ['bike', 'half_marathon', 'ebc']);
  assert.equal(seed.races[0].race_date, '2027-11-07');
  assert.equal(seed.habits.length, 8);
  assert.equal(seed.habits.filter((h) => h.gated_by_offer).length, 0);
  assert.equal(seed.quick_meals.length, 12);
  for (const meal of seed.quick_meals) assert.deepEqual(checkFood(meal), { ok: true, matches: [] }, meal.name);
  assert.deepEqual(seed.companies.filter((c) => c.tier === 1).map((c) => c.name), ['Humanoid']);
});

const file = (tables, extra = {}) => ({ ...buildExport(A, tables, '2026-12-24T00:00:00Z'), ...extra });

test('import validation', () => {
  assert.deepEqual(validateImport(file({ meals: [{ id: B }] })), { ok: true, counts: { meals: 1 } });
  const bad = [
    [null, /not an Athlete OS export/], [file({}, { schema_version: 99 }), /newer version/], [file({}, { schema_version: 'x' }), /schema version/],
    [file({ users: [] }), /unknown table: users/], [file({ meals: {} }), /not a list/], [file({ meals: [{ id: 'x' }] }), /valid id/],
    [file({ meals: [{ id: B }, { id: B }] }), /repeats an id/], [file({ meals: [{ id: B, 'a-b': 1 }] }), /column name/],
    [file({ quick_meals: [{ id: B, name: 'Bacon roll', ingredients: [] }] }), /not on your diet: bacon/],
  ];
  for (const [input, message] of bad) assert.match(validateImport(input).error, message);
});

test('importing your own file keeps ids; another account gets new, consistent ones', () => {
  const habit = uuid();
  const run = uuid();
  const tables = {
    habits: [{ id: habit, user_id: A }],
    habit_checks: [{ id: deterministicId(A, 'habit_checks', `${habit}:2026-12-24`), user_id: A, habit_id: habit, date: '2026-12-24' }],
    runs: [{ id: run, user_id: A, plan_session_id: null }],
    offers: [{ id: uuid(), user_id: A, letter_path: `${A}/x/y.pdf` }],
  };
  const own = rewriteImport(file(tables), A, 'T');
  assert.equal(own.habit_checks[0].id, tables.habit_checks[0].id);
  assert.equal(own.offers[0].letter_path, `${A}/x/y.pdf`);

  const other = rewriteImport(file(tables), B, 'T');
  assert.equal(other.habits[0].user_id, B);
  assert.notEqual(other.habits[0].id, habit);
  assert.equal(other.habit_checks[0].habit_id, other.habits[0].id);
  assert.equal(other.habit_checks[0].id, naturalId(B, 'habit_checks', other.habit_checks[0]));
  assert.equal(other.offers[0].letter_path, null);
  assert.deepEqual(rewriteImport(file(tables), B, 'T'), other);
});
