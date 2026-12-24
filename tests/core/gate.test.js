import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gateOpen, isUnlocked } from '../../js/core/gate.js';

const fixtures = JSON.parse(readFileSync(new URL('../sql/gate-fixtures.json', import.meta.url), 'utf8'));
const confirmed = { confirmed_at: '2027-05-01T12:00:00Z', revoked_at: null, deleted_at: null };

for (const { name, offers, settings, expected } of fixtures) {
  test(`gate fixture: ${name}`, () => assert.equal(gateOpen({ offers, settings }), expected));
}

test('every combination of confirmed, revoked, deleted and manual', () => {
  const T = '2027-05-01T12:00:00Z';
  for (let bits = 0; bits < 16; bits++) {
    const [c, r, d, manual] = [1, 2, 4, 8].map((b) => Boolean(bits & b));
    const offers = [{ confirmed_at: c ? T : null, revoked_at: r ? T : null, deleted_at: d ? T : null }];
    assert.equal(gateOpen({ offers, settings: { manual_unlock: manual } }), manual || (c && !r && !d), `bits ${bits}`);
  }
});

test('missing state is sealed', () => {
  assert.equal(gateOpen(), false);
  assert.equal(gateOpen({ offers: undefined, settings: null }), false);
});

test('isUnlocked follows the goal row, not the goal name', () => {
  const goals = [{ key: 'career', gated_by_offer: false }, { key: 'bike', gated_by_offer: true }];
  const sealed = { goals, offers: [], settings: {} };
  assert.equal(isUnlocked('career', sealed), true);
  assert.equal(isUnlocked('bike', sealed), false);
  assert.equal(isUnlocked('unknown', sealed), false);
  assert.equal(isUnlocked('bike', { ...sealed, offers: [confirmed] }), true);
  assert.equal(isUnlocked('bike', { ...sealed, goals: [{ key: 'bike', gated_by_offer: false }] }), true);
  assert.equal(isUnlocked('career', { ...sealed, goals: [{ key: 'career', gated_by_offer: true }] }), false);
});
