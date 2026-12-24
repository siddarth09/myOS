import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../../js/core/progress.js';
import { capStatus, monthSummary, projectSavings, parseCsv } from '../../js/core/money.js';
import { rangeDays } from '../../js/util/dates.js';

test('career progress', () => {
  const at = (...statuses) => p.careerProgress({ applications: statuses.map((status) => ({ status })), gateOffer: null });
  assert.deepEqual([at(), at('applied'), at('applied', 'screen'), at('interview', 'rejected'), at('offer')], [0, 10, 30, 60, 60]);
  assert.equal(p.careerProgress({ applications: [], gateOffer: { id: 'x' } }), 100);
  assert.equal(p.careerProgress({ applications: [{ status: 'interview', deleted_at: 'x' }] }), 0);
});

test('bike progress', () => {
  const bikes = [{ shortlisted: true }, { shortlisted: true }, {}];
  assert.equal(p.bikeProgress({ bikes: [], savedAmount: 0, targetAmount: null }), 0);
  assert.equal(p.bikeProgress({ bikes, savedAmount: 0, targetAmount: null }), 50);
  assert.equal(p.bikeProgress({ bikes, savedAmount: 9000, targetAmount: 1000 }), 90);
  assert.equal(p.bikeProgress({ bikes: [], purchased: true }), 100);
});

test('half and EBC progress', () => {
  const sessions = [{ kind: 'easy', completed_run_id: 'r' }, { kind: 'long' }, { kind: 'rest' }, { kind: 'race' }];
  assert.equal(p.halfProgress({ sessions, todayIso: '2027-08-01' }), 45);
  assert.equal(p.halfProgress({ sessions, raceDone: true }), 100);
  assert.equal(p.halfProgress({ sessions: [] }), 0);
  const trek = [{ kind: 'stairs', completed: true }, { kind: 'strength' }, { kind: 'rest' }];
  assert.equal(p.ebcProgress({ sessions: trek, checklist: [{ done: true }, { done: false }], savedAmount: 500, targetAmount: 1000 }), 50);
  assert.equal(p.ebcProgress({ sessions: [], checklist: [], savedAmount: 5, targetAmount: 0 }), 0);
});

test('fitness and life admin use a rolling four weeks', () => {
  const todayIso = '2027-05-28';
  const month = rangeDays('2027-05-01', todayIso);
  const rows = (days) => days.map((date) => ({ date }));
  assert.equal(p.fitnessMindProgress({ workouts: rows(month), meditations: rows(month), todayIso }), 100);
  assert.equal(p.fitnessMindProgress({ workouts: rows(month.slice(-7)), meditations: [], todayIso }), 13); // one good week of four
  assert.equal(p.fitnessMindProgress({ workouts: [], meditations: rows([month[0], month[0], '2027-04-30']), todayIso }), 2);
  const habitDays = month.map((date, i) => ({ date, fraction: i % 2 ? 0.8 : 0.79 }));
  assert.equal(p.lifeAdminProgress({ expenseDays: month, proteinHitDays: [], habitDays, todayIso }), 50);
});

test('month summary', () => {
  const categories = [
    { id: 'g', name: 'Groceries', kind: 'expense', monthly_budget: 400, sort: 1 },
    { id: 'r', name: 'Rent', kind: 'expense', monthly_budget: null, sort: 0 }, { id: 's', name: 'Salary', kind: 'income' },
  ];
  const tx = (date, amount, kind, category_id, extra) => ({ date, amount, kind, category_id, ...extra });
  const out = monthSummary([
    tx('2027-05-01', 0.1, 'expense', 'g'), tx('2027-05-31', 0.2, 'expense', 'g'), tx('2027-05-15', '5000', 'income', 's'),
    tx('2027-06-01', 99, 'expense', 'g'), tx('2027-05-02', 10, 'expense', null), tx('2027-05-02', 77, 'expense', 'g', { deleted_at: 'x' }),
  ], categories, '2027-05-20');
  assert.deepEqual([out.income, out.expense, out.net], [5000, 10.3, 4989.7]);
  assert.deepEqual(out.byCategory.map((c) => [c.category.name, c.spent, c.budget, c.pct]),
    [['Rent', 0, null, null], ['Groceries', 0.3, 400, 0], ['Uncategorized', 10, null, null]]);
});

test('savings projection', () => {
  const fromIso = '2027-01-31';
  assert.deepEqual(projectSavings({ target: 1000, saved: 100, monthly: 300, fromIso }), { completeOn: '2027-04-30', months: 3 });
  assert.deepEqual(projectSavings({ target: 1000, saved: 0, monthly: 333, fromIso }).months, 4);
  assert.deepEqual(projectSavings({ target: 1000, saved: 0, monthly: 333.33, fromIso }).months, 4);
  assert.deepEqual(projectSavings({ target: 1000, saved: 1200, monthly: 0, fromIso }), { completeOn: fromIso, months: 0 });
  for (const bad of [{ target: null, saved: 0, monthly: 10 }, { target: 100, saved: 0, monthly: 0 }]) {
    assert.deepEqual(projectSavings({ ...bad, fromIso }), { completeOn: null, months: null });
  }
});

test('CSV: BOM, CRLF, quotes, header order, amount styles', () => {
  const text = '\uFEFFDescription,Amount,Date,Category\r\n'
    + '"Trader Joe\'s, Boston",(12.50),5/3/2027,Groceries\r\n'
    + 'Paycheck,"$1,234.50",2027-05-15,Salary\r\n'
    + '"The ""T"" pass",-$90,05/01/2027,Transport\r\n';
  assert.deepEqual(parseCsv(text), {
    errors: [],
    rows: [
      { date: '2027-05-03', amount: 12.5, kind: 'expense', category: 'Groceries', note: "Trader Joe's, Boston" },
      { date: '2027-05-15', amount: 1234.5, kind: 'income', category: 'Salary', note: 'Paycheck' },
      { date: '2027-05-01', amount: 90, kind: 'expense', category: 'Transport', note: 'The "T" pass' },
    ],
  });
});

test('CSV: bad lines are reported by line number and the rest still import', () => {
  const text = [
    'date,amount,category,note', '2027-02-30,-5,Misc,bad date', '2027-05-01,abc,Misc,bad amount', '',
    '2027-05-02,"-7",Misc,"two\nlines"', '2027-05-03,-1,234.50,Misc,unquoted comma', '2027-05-04,-3,Misc,"never closed',
    '2027-05-05,-4,Misc,ok', '2027-05-06,0,Misc,zero',
  ].join('\n');
  const { rows, errors } = parseCsv(text);
  assert.deepEqual(rows.map((r) => r.date), ['2027-05-02', '2027-05-05']);
  assert.deepEqual(errors.map((e) => e.line), [2, 3, 7, 8, 10]);
});

test('CSV: no header, unusable header, empty file', () => {
  assert.equal(parseCsv('5/3/2027,-4.25,Eating out,Dosa').rows[0].amount, 4.25);
  assert.equal(parseCsv('foo,bar\n1,2').errors[0].line, 1);
  assert.deepEqual(parseCsv(''), { rows: [], errors: [] });
});

test('capStatus: what is left, and whether the budgets still fit', () => {
  const byCategory = [{ spent: 467, budget: 467 }, { spent: 90, budget: 70 }, { spent: 0, budget: 28 }, { spent: 5, budget: null }];
  assert.deepEqual(capStatus({ cap: 600, expense: 562, byCategory }), { cap: 600, left: 38, pct: 94, budgeted: 565, spare: 35, onTrackFor: 590 });
  assert.equal(capStatus({ cap: 600, expense: 640, byCategory }).left, -40);
  for (const cap of [null, 0, undefined]) assert.equal(capStatus({ cap, expense: 1, byCategory }), null);
});
