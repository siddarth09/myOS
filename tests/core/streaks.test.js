import test from 'node:test';
import assert from 'node:assert/strict';
import { currentStreak, longestStreak, isHabitScheduled } from '../../js/core/streaks.js';
import { rangeDays, today } from '../../js/util/dates.js';

test('current streak: open today does not break it, a missed yesterday does', () => {
  const days = rangeDays('2027-05-01', '2027-05-05');
  assert.equal(currentStreak(days, '2027-05-05'), 5);
  assert.equal(currentStreak(days, '2027-05-06'), 5);
  assert.equal(currentStreak(days, '2027-05-07'), 0);
  assert.equal(currentStreak([], '2027-05-07'), 0);
  assert.equal(currentStreak(['2027-05-07'], '2027-05-07'), 1);
});

test('gaps, duplicates, order and future dates', () => {
  const days = ['2027-05-05', '2027-05-01', '2027-05-04', '2027-05-04', '2027-05-02', '2027-05-09'];
  assert.equal(currentStreak(days, '2027-05-05'), 2);
  assert.equal(longestStreak(days), 2);
  assert.equal(longestStreak([]), 0);
});

test('streaks run through DST changes, leap day and new year', () => {
  assert.equal(currentStreak(rangeDays('2027-03-12', '2027-03-16'), '2027-03-16'), 5);
  assert.equal(currentStreak(rangeDays('2027-11-05', '2027-11-09'), '2027-11-09'), 5);
  assert.equal(currentStreak(rangeDays('2028-02-27', '2028-03-01'), '2028-03-01'), 4);
  assert.equal(longestStreak(rangeDays('2027-12-30', '2028-01-02')), 4);
});

test('a check just before New York midnight belongs to the ending day', () => {
  const lateCheck = today('America/New_York', new Date('2027-11-08T04:55:00Z')); // 23:55 on the fall-back day
  assert.equal(lateCheck, '2027-11-07');
  assert.equal(currentStreak(['2027-11-06', lateCheck], '2027-11-08'), 2);
});

test('unscheduled days are skipped', () => {
  const weekdays = { isScheduled: (iso) => isHabitScheduled({ schedule: 'weekdays' }, iso) };
  const days = ['2027-05-06', '2027-05-07', '2027-05-10']; // Thu, Fri, Mon
  assert.equal(currentStreak(days, '2027-05-10', weekdays), 3);
  assert.equal(currentStreak(days, '2027-05-10'), 1);
  assert.equal(longestStreak(days, weekdays), 3);
  assert.equal(currentStreak(days, '2027-05-12', weekdays), 0);
});

test('isHabitScheduled', () => {
  assert.equal(isHabitScheduled({ schedule: 'daily' }, '2027-05-09'), true);
  assert.equal(isHabitScheduled({}, '2027-05-09'), true);
  assert.equal(isHabitScheduled({ schedule: 'weekdays' }, '2027-05-09'), false);
  assert.equal(isHabitScheduled({ schedule: { days: [0, 3] } }, '2027-05-09'), true);
  assert.equal(isHabitScheduled({ schedule: { days: [0, 3] } }, '2027-05-10'), false);
  assert.equal(isHabitScheduled({ schedule: { days: [] } }, '2027-05-10'), false);
});
