import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_HABITS, autoCount } from '../../js/core/auto-habits.js';
import { SEED } from '../../js/config-seed.js';

const rule = (table, habit) => AUTO_HABITS[table].find((r) => !habit || r.habit === habit);
const day = '2027-03-01';

test('every rule points at a seeded habit', () => {
  const names = SEED.habits.map((x) => x.key);
  for (const r of Object.values(AUTO_HABITS).flat()) assert.ok(names.includes(r.habit), r.habit);
});

test('a practice ticks its own habit once', () => {
  const morning = rule('meditation_sessions', 'Morning meditation');
  const row = { id: 'a', date: day, kind: 'morning_meditation' };
  assert.equal(autoCount(morning, { row }), 1);
  assert.equal(autoCount(rule('meditation_sessions', 'Evening cleaning'), { row }), null);
  assert.equal(autoCount(morning, { row: { ...row, notes: 'edited' }, before: row }), null, 'editing a log does not re-tick');
  assert.equal(autoCount(morning, { row, before: { ...row, kind: 'prayer' } }), 1, 'correcting the kind does');
  assert.equal(autoCount(morning, { row: { ...row, date: '2027-03-02' }, before: row }), 1, 'so does moving it to another day');
  assert.equal(autoCount(morning, { row, count: 1 }), null, 'already ticked');
  assert.equal(autoCount(morning, { row, count: 1, target: 2 }), 2, 'twice-a-day habits count each practice');
  assert.equal(autoCount(morning, { row: { ...row, deleted_at: 'x' }, before: row }), null);
});

test('sleep needs seven hours', () => {
  const sleep = rule('sleep_logs');
  assert.equal(autoCount(sleep, { row: { date: day, hours: 6.9 } }), null);
  assert.equal(autoCount(sleep, { row: { date: day, hours: 7 } }), 1);
  assert.equal(autoCount(sleep, { row: { date: day, hours: 7.5 }, before: { date: day, hours: 6 } }), 1);
});

test('water and protein tick on the log that reaches the target, and only on that one', () => {
  const water = rule('water_logs');
  const settings = { water_target_ml: 3000, protein_target_g: 110 };
  const log = (ml) => ({ id: 'n', date: day, ml });
  assert.equal(autoCount(water, { row: log(500), others: [{ ml: 2000 }], settings }), null);
  assert.equal(autoCount(water, { row: log(1000), others: [{ ml: 2000 }], settings }), 1);
  assert.equal(autoCount(water, { row: log(250), others: [{ ml: 3000 }], settings }), null, 'unticked by hand, then one more glass');
  assert.equal(autoCount(water, { row: log(1000), before: log(500), others: [{ ml: 2000 }], settings }), 1, 'correcting an amount upwards');
  assert.equal(autoCount(water, { row: log(1000), others: [{ ml: 2000 }], settings, target: 3 }), 3, 'the target is the whole day');
  assert.equal(autoCount(water, { row: log(9000), others: [], settings: { water_target_ml: 0 } }), null);
  assert.equal(autoCount(rule('meals'), { row: { date: day, protein_g: 30 }, others: [{ protein_g: 85 }], settings }), 1);
});

test('any expense ticks, income does not', () => {
  assert.equal(autoCount(rule('transactions'), { row: { date: day, kind: 'expense' } }), 1);
  assert.equal(autoCount(rule('transactions'), { row: { date: day, kind: 'income' } }), null);
});

test('two applications or messages make the career habit', () => {
  const [apps, outreach] = [rule('applications'), rule('outreach')];
  assert.equal(autoCount(apps, { row: { applied_on: day } }), null);
  assert.equal(autoCount(outreach, { row: { sent_on: day }, others: [{}] }), 1);
  assert.equal(autoCount(apps, { row: { applied_on: day }, others: [{}, {}] }), null, 'a third does not undo a manual untick');
  assert.equal(autoCount(apps, { row: { applied_on: day, status: 'screen' }, before: { applied_on: day }, others: [{}] }), null);
  assert.equal(autoCount(apps, { row: { applied_on: day }, target: 2 }), 1, 'when the habit counts to two, each one adds a tick');
  assert.equal(autoCount(apps, { row: { applied_on: day }, others: [{}], target: 2, count: 1 }), 2);
});
