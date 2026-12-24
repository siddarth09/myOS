import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyScore, weeklyScore } from '../../js/core/score.js';

const perfect = () => ({
  habits: { scheduled: 8, done: 8 },
  training: { active: true, planned: 'long', done: true },
  career: { active: true, appsThisWeek: 10, outreachThisWeek: 5, weeklyAppTarget: 10, weeklyOutreachTarget: 5, daysElapsed: 7 },
  mind: { active: true, morning: true, evening: true },
  nutrition: { active: true, proteinG: 120, proteinTarget: 110, waterMl: 3000, waterTarget: 3000 },
});

test('a perfect day is 100 and the points are the weights', () => {
  const { score, breakdown } = dailyScore(perfect());
  assert.equal(score, 100);
  assert.deepEqual(Object.values(breakdown).map((b) => b.points), [35, 20, 20, 15, 10]);
});

test('sealed goals drop out and the rest renormalises', () => {
  const sealed = {
    habits: { scheduled: 2, done: 1 }, training: { active: false }, mind: { active: false }, nutrition: { active: false },
    career: { ...perfect().career },
  };
  const { score, breakdown } = dailyScore(sealed);
  assert.equal(score, Math.round((100 * (17.5 + 20)) / 55));
  assert.equal(breakdown.training.active, false);
  assert.equal(breakdown.training.points, 0);
  sealed.habits.done = 2;
  assert.equal(dailyScore(sealed).score, 100);
});

test('nothing active scores 0, never NaN', () => {
  for (const input of [undefined, {}, { habits: { scheduled: 0, done: 0 } }]) {
    const { score, breakdown } = dailyScore(input);
    assert.equal(score, 0);
    for (const b of Object.values(breakdown)) assert.deepEqual([b.active, b.fraction, b.points], [false, 0, 0]);
  }
});

test('no habits scheduled renormalises instead of costing 35 points', () => {
  assert.equal(dailyScore({ ...perfect(), habits: { scheduled: 0, done: 0 } }).score, 100);
});

test('training: rest day, missed session, extra workout', () => {
  const fraction = (training) => dailyScore({ training: { active: true, ...training } }).breakdown.training.fraction;
  assert.equal(fraction({ planned: 'rest', done: false }), 1);
  assert.equal(fraction({ planned: 'tempo', done: false }), 0);
  assert.equal(fraction({ planned: null, done: true }), 1);
  assert.equal(fraction({ planned: null, done: false }), 0);
});

test('career: expected share grows through the week, targets count equally', () => {
  const fraction = (career) => dailyScore({ career: { ...perfect().career, ...career } }).breakdown.career;
  assert.equal(fraction({ appsThisWeek: 2, outreachThisWeek: 1, daysElapsed: 1 }).fraction, 1);
  assert.equal(fraction({ appsThisWeek: 0, outreachThisWeek: 0, daysElapsed: 1 }).fraction, 0);
  assert.equal(fraction({ appsThisWeek: 50, outreachThisWeek: 0 }).fraction, 0.5); // no hiding behind applications
  assert.equal(fraction({ appsThisWeek: 5, outreachThisWeek: 0, weeklyOutreachTarget: 0 }).fraction, 0.5);
  assert.equal(fraction({ weeklyAppTarget: 0, weeklyOutreachTarget: 0 }).active, false);
  assert.ok(Number.isFinite(fraction({ daysElapsed: 0 }).fraction));
});

test('mind and nutrition give partial credit and survive missing targets', () => {
  assert.equal(dailyScore({ mind: { active: true, morning: true, evening: false } }).score, 50);
  const nutrition = { active: true, proteinG: 55, proteinTarget: 110, waterMl: 6000, waterTarget: 3000 };
  assert.equal(dailyScore({ nutrition }).score, 75);
  assert.equal(dailyScore({ nutrition: { ...nutrition, proteinTarget: 0 } }).score, 100);
  assert.equal(dailyScore({ nutrition: { active: true, proteinTarget: null, waterTarget: 0 } }).breakdown.nutrition.active, false);
});

test('weekly score', () => {
  assert.equal(weeklyScore([80, 90, 70], false), 80);
  assert.equal(weeklyScore([80, 90, 70], true), 85);
  assert.equal(weeklyScore([100, 99], true), 100);
  assert.equal(weeklyScore([], false), 0);
});
