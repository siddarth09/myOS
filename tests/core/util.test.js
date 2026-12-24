import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as d from '../../js/util/dates.js';
import * as f from '../../js/util/format.js';
import { uuid, deterministicId } from '../../js/util/id.js';

test('today uses the New York calendar day, not UTC', () => {
  assert.equal(d.today(undefined, new Date('2027-01-02T04:59:59Z')), '2027-01-01');
  assert.equal(d.today(undefined, new Date('2027-01-02T05:00:00Z')), '2027-01-02');
  assert.equal(d.today('UTC', new Date('2027-01-02T04:59:59Z')), '2027-01-02');
});

test('today across both DST changes', () => {
  // Spring forward 2027-03-14: midnight is UTC-5 at the start of the day and UTC-4 at its end.
  assert.equal(d.today(undefined, new Date('2027-03-14T04:59:00Z')), '2027-03-13');
  assert.equal(d.today(undefined, new Date('2027-03-14T05:00:00Z')), '2027-03-14');
  assert.equal(d.today(undefined, new Date('2027-03-15T03:59:00Z')), '2027-03-14');
  assert.equal(d.today(undefined, new Date('2027-03-15T04:00:00Z')), '2027-03-15');
  // Fall back 2027-11-07.
  assert.equal(d.today(undefined, new Date('2027-11-07T04:00:00Z')), '2027-11-07');
  assert.equal(d.today(undefined, new Date('2027-11-08T04:59:00Z')), '2027-11-07');
  assert.equal(d.today(undefined, new Date('2027-11-08T05:00:00Z')), '2027-11-08');
});

test('day arithmetic over DST, leap days and years', () => {
  assert.equal(d.addDays('2027-03-13', 2), '2027-03-15');
  assert.equal(d.diffDays('2027-03-13', '2027-03-15'), 2);
  assert.equal(d.diffDays('2027-11-08', '2027-11-06'), -2);
  assert.equal(d.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(d.addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(d.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(d.addMonths('2027-12-31', 2), '2028-02-29');
  assert.equal(d.addMonths('2027-01-15', -1), '2026-12-15');
  assert.equal(d.endOfMonth('2027-12-05'), '2027-12-31');
  assert.equal(d.startOfMonth('2027-12-05'), '2027-12-01');
});

test('weeks run Monday to Sunday', () => {
  assert.equal(d.startOfWeek('2027-11-07'), '2027-11-01');
  assert.equal(d.startOfWeek('2027-11-01'), '2027-11-01');
  assert.equal(d.endOfWeek('2027-11-01'), '2027-11-07');
  assert.equal(d.weekday('2027-11-07'), 0);
  assert.ok(d.isSunday('2027-11-07'));
  assert.equal(d.rangeDays('2027-11-06', '2027-11-08').length, 3);
  assert.deepEqual(d.rangeDays('2027-11-08', '2027-11-06'), []);
});

test('first Sunday of November and paydays', () => {
  assert.equal(d.firstSundayOfNovember(2027), '2027-11-07');
  assert.equal(d.firstSundayOfNovember(2026), '2026-11-01');
  assert.equal(d.nextPayday('2027-06-01'), '2027-06-15');
  assert.equal(d.nextPayday('2027-06-15'), '2027-06-30');
  assert.equal(d.nextPayday('2027-12-31'), '2028-01-15');
  assert.equal(d.nextPayday('2028-02-15'), '2028-02-29');
});

test('validation and display of days', () => {
  assert.ok(d.isValidIso('2028-02-29'));
  for (const bad of ['2027-02-29', '2027-13-01', '2027-1-1', '', null, undefined, 20270101]) assert.equal(d.isValidIso(bad), false);
  assert.equal(d.formatDay('2027-11-07'), 'Sun, Nov 7');
  assert.equal(d.formatDay('2027-11-07', { month: 'long', year: 'numeric' }), 'November 2027');
});

test('formatting', () => {
  assert.equal(f.formatMoney(1200), '$1,200');
  assert.equal(f.formatMoney(12.5, 'GBP'), '£12.50');
  assert.equal(f.formatMoney(null), '—');
  assert.equal(f.formatPace(330), '5:30 /km');
  assert.equal(f.formatPace(330, 'mi'), '8:51 /mi');
  assert.equal(f.formatDuration(6750), '1:52:30');
  assert.equal(f.formatDuration(3150), '52:30');
  assert.equal(f.formatDuration(3599.7), '1:00:00');
  assert.equal(f.parseDuration('1:52:30'), 6750);
  assert.equal(f.parseDuration('52:30'), 3150);
  assert.equal(f.parseDuration('95:00'), 5700);
  for (const bad of ['', null, 'abc', '1:75:00', '10:99', '45']) assert.equal(f.parseDuration(bad), null);
  assert.equal(f.formatDistance(21.0975, 'km'), '21.1 km');
  assert.equal(f.formatDistance(21.0975, 'mi'), '13.1 mi');
  assert.equal(f.formatNumber(1234.567, 1), '1,234.6');
  assert.ok(Math.abs(f.miToKm(f.kmToMi(10)) - 10) < 1e-9);
});

test('ids', () => {
  assert.match(uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(uuid(), uuid());
  assert.notEqual(deterministicId('a', 'bc'), deterministicId('ab', 'c'));
  // Check the hand-written SHA-1 against Node's, over lengths that cross the padding boundaries.
  for (const n of [0, 1, 30, 34, 35, 36, 43, 44, 45, 100, 1000]) {
    const parts = ['u', 'x'.repeat(n)];
    const hash = createHash('sha1')
      .update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex')).update(JSON.stringify(parts)).digest();
    hash[6] = (hash[6] & 15) | 0x50;
    hash[8] = (hash[8] & 63) | 0x80;
    assert.equal(deterministicId(...parts).replaceAll('-', ''), hash.subarray(0, 16).toString('hex'));
  }
});
