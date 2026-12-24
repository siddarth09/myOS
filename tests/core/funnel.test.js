import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SAMPLE, funnelStages, lastTouch, rate, reachedStage, repliesByCompany, replyStats, replyTo, trackApplications,
} from '../../js/core/funnel.js';
import { careerStage } from '../../js/core/progress.js';

const TODAY = '2027-03-31';
const ev = (application_id, status_from, status_to, happened_on = '2027-03-01', extra = {}) => ({ application_id, status_from, status_to, happened_on, ...extra });
const app = (id, status = 'applied', extra = {}) => ({ id, status, applied_on: '2027-03-01', last_contact_on: null, next_follow_up_on: null, ...extra });
const track = (a, events = [], coldAfter = 21) => trackApplications([a].flat(), events, { todayIso: TODAY, coldAfter });
const one = (...args) => track(...args)[0];

test('the furthest stage outlives a rejection', () => {
  const rejected = app('a', 'rejected');
  assert.equal(reachedStage(rejected, [ev('a', null, 'applied'), ev('a', 'applied', 'interview'), ev('a', 'interview', 'rejected')]), 'interview');
  assert.equal(reachedStage(rejected, [ev('a', 'screen', 'rejected')]), 'screen', 'the stage it left counts when its own entry is missing');
  assert.equal(reachedStage(rejected, [ev('a', 'applied', 'rejected')]), 'applied');
  assert.equal(reachedStage(rejected), 'applied');
  assert.equal(reachedStage(app('a', 'screen')), 'screen', 'the current status counts without any history');
  assert.equal(reachedStage(app('a', 'applied'), [ev('a', 'applied', 'offer')]), 'offer');
  assert.equal(reachedStage(app('a'), [ev('a', 'applied', 'interview', '2027-03-01', { deleted_at: 'x' })]), 'applied', 'an undone move does not count');
});

test('a reply is a conversation or a no; silence and withdrawing are neither', () => {
  assert.equal(replyTo(app('a', 'interview')), 'positive');
  assert.equal(replyTo(app('a', 'rejected'), [ev('a', 'interview', 'rejected')]), 'positive');
  assert.equal(replyTo(app('a', 'rejected')), 'rejected');
  assert.equal(replyTo(app('a', 'withdrawn')), null);
  assert.equal(replyTo(app('a', 'withdrawn'), [ev('a', 'screen', 'withdrawn')]), 'positive');
  assert.equal(replyTo(app('a')), null);
});

test('the last touch is the latest of contact, applying and status changes', () => {
  assert.equal(lastTouch(app('a')), '2027-03-01');
  assert.equal(lastTouch(app('a', 'screen', { last_contact_on: '2027-03-09' }), [ev('a', 'applied', 'screen', '2027-03-05')]), '2027-03-09');
  assert.equal(lastTouch(app('a', 'screen', { last_contact_on: '2027-03-02' }), [ev('a', 'applied', 'screen', '2027-03-05')]), '2027-03-05');
  assert.equal(lastTouch({ status: 'applied' }), null);
});

test('cold starts the day after the limit', () => {
  assert.deepEqual([one(app('a', 'applied', { applied_on: '2027-03-10' })).quietDays, one(app('a', 'applied', { applied_on: '2027-03-10' })).cold], [21, false]);
  assert.equal(one(app('a', 'applied', { applied_on: '2027-03-09' })).cold, true);
  assert.equal(one(app('a', 'applied', { applied_on: '2027-03-09' }), [], 30).cold, false);
  assert.equal(one(app('a', 'applied', { applied_on: '2027-03-09' }), [], null).cold, true, 'no setting means 21 days');
});

test('contact, a status change or a planned follow-up brings it back', () => {
  const old = { applied_on: '2027-01-01' };
  assert.equal(one(app('a', 'applied', old)).cold, true);
  assert.equal(one(app('a', 'applied', { ...old, last_contact_on: TODAY })).cold, false);
  assert.equal(one(app('a', 'screen', old), [ev('a', 'applied', 'screen', '2027-03-20')]).cold, false);
  assert.equal(one(app('a', 'applied', { ...old, next_follow_up_on: TODAY })).cold, false, 'due today is still planned');
  assert.equal(one(app('a', 'applied', { ...old, next_follow_up_on: '2027-03-30' })).cold, true, 'a missed follow-up does not keep it warm');
});

test('only applications in play go cold, and a conversation is one that has not', () => {
  const old = { applied_on: '2027-01-01' };
  for (const status of ['offer', 'rejected', 'withdrawn']) assert.equal(one(app('a', status, old)).cold, false, status);
  assert.equal(one(app('a', 'interview', old)).conversation, false);
  assert.equal(one(app('a', 'interview', { ...old, last_contact_on: '2027-03-25' })).conversation, true);
  assert.equal(one(app('a')).conversation, false);
  const undated = one({ id: 'a', status: 'applied' });
  assert.deepEqual([undated.cold, undated.quietDays], [false, null]);
  assert.equal(one(app('a', 'applied', { applied_on: '2027-04-05' })).quietDays, 0, 'a day to come is not negative silence');
});

test('events belong to their own application, and deleted rows are left out', () => {
  const rows = track([app('a', 'rejected'), app('b', 'rejected'), app('c', 'interview', { deleted_at: 'x' })], [ev('a', 'interview', 'rejected')]);
  assert.deepEqual(rows.map((r) => r.reached), ['interview', 'applied']);
});

const many = (n, status, extra) => Array.from({ length: n }, (_, i) => app(`${status}-${i}-${JSON.stringify(extra ?? {})}`, status, extra));

test('each stage counts everyone who got at least that far', () => {
  const rows = track([...many(16, 'applied'), ...many(2, 'screen'), app('x', 'interview'), app('y', 'rejected')], [ev('y', 'applied', 'interview')]);
  assert.deepEqual(funnelStages(rows), [
    { stage: 'applied', count: 20, conversion: null },
    { stage: 'screen', count: 4, conversion: { part: 4, whole: 20, pct: 20 } },
    { stage: 'interview', count: 2, conversion: { part: 2, whole: 4, pct: null } },
    { stage: 'offer', count: 0, conversion: { part: 0, whole: 2, pct: null } },
  ]);
  assert.deepEqual(funnelStages([]).map((s) => s.count), [0, 0, 0, 0]);
});

test('no percentage below the smallest sample', () => {
  assert.equal(rate(1, MIN_SAMPLE - 1).pct, null);
  assert.equal(rate(1, MIN_SAMPLE).pct, 10);
  assert.equal(rate(0, 0).pct, null);
});

test('every application has exactly one outcome', () => {
  const old = { applied_on: '2027-01-01' };
  const stats = replyStats(track([
    ...many(6, 'applied', { applied_on: '2027-03-20' }), ...many(5, 'applied', old), ...many(3, 'rejected'), ...many(2, 'screen', old), ...many(1, 'withdrawn'),
    app('late', 'rejected'),
  ], [ev('late', 'interview', 'rejected')]));
  assert.deepEqual([stats.sent, stats.positive, stats.rejected, stats.waiting, stats.silent, stats.withdrawn], [18, 3, 3, 6, 5, 1]);
  assert.equal(stats.positive + stats.rejected + stats.waiting + stats.silent + stats.withdrawn, stats.sent);
  assert.equal(stats.response.pct, 33);
  assert.equal(stats.positiveRate.pct, 17);
});

test('replies split by kind of company and tier', () => {
  const companies = [{ id: 'h', is_humanoid: true, tier: 1 }, { id: 'o', is_humanoid: false, tier: 2 }];
  const rows = track([...many(10, 'applied', { company_id: 'o' }), ...many(2, 'screen', { company_id: 'h' }), app('n', 'rejected', { company_id: null })]);
  const { kind, tier } = repliesByCompany(rows, companies);
  assert.deepEqual(kind.map((g) => [g.key, g.sent, g.positive, g.response.pct]), [['humanoid', 2, 2, null], ['other', 10, 0, 0], ['unknown', 1, 0, null]]);
  assert.deepEqual(tier.map((g) => [g.key, g.sent]), [[1, 2], [2, 10]]);
  assert.deepEqual(repliesByCompany(track(many(3, 'applied', { company_id: 'o' })), companies).tier, [], 'one tier is not a comparison');
});

test('the career stage in words', () => {
  const stage = (applications, gateOffer) => { const { value, label } = careerStage({ applications, gateOffer }); return `${value} ${label}`; };
  assert.equal(stage([]), '0 Not started');
  assert.equal(stage([app('a', 'rejected')]), '10 Applied');
  assert.equal(stage([app('a'), app('b', 'screen')]), '30 Screening');
  assert.equal(stage([app('a', 'interview', { cold: true }), app('b', 'interview')]), '60 Interviewing');
  assert.equal(stage([app('a', 'interview', { cold: true }), app('b', 'screen')]), '60 Interviewed', 'the value stays, the words do not claim it is live');
  assert.equal(stage([app('a', 'offer')]), '60 Offer in hand');
  assert.equal(stage([], { id: 'o' }), '100 Hired');
});
