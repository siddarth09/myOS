/** How the job search converts: stages reached, replies, and applications that went quiet. Pure. */
import { diffDays } from '../util/dates.js';

/** The way forward, in order. Rejected and withdrawn are ends, not stages. */
export const STAGES = ['applied', 'screen', 'interview', 'offer'];
export const DEFAULT_COLD_DAYS = 21;
/** Below this many applications a percentage says more than the data does. */
export const MIN_SAMPLE = 10;

const IN_PLAY = ['applied', 'screen', 'interview'];
const live = (rows) => (rows ?? []).filter((r) => !r.deleted_at);
const statusesOf = (application, events) => [application.status, ...events.flatMap((e) => [e.status_from, e.status_to])];

/**
 * The furthest stage an application ever got to, whatever happened to it afterwards.
 * @param {object} application @param {object[]} [events] its application_events
 * @returns {'applied'|'screen'|'interview'|'offer'}
 */
export function reachedStage(application, events = []) {
  return STAGES[Math.max(0, ...statusesOf(application, live(events)).map((s) => STAGES.indexOf(s)))];
}

/**
 * What came back. An answer that led somewhere is positive even when it ended in a rejection later;
 * 'rejected' is a no without a conversation. Withdrawing is Sid's move, so it is not a reply.
 * @returns {'positive'|'rejected'|null}
 */
export function replyTo(application, events = []) {
  if (reachedStage(application, events) !== 'applied') return 'positive';
  return statusesOf(application, live(events)).includes('rejected') ? 'rejected' : null;
}

/** The last day anything happened: contact, a status change, or applying. */
export function lastTouch(application, events = []) {
  return [application.last_contact_on, application.applied_on, ...live(events).map((e) => e.happened_on)]
    .filter(Boolean).reduce((latest, day) => (!latest || day > latest ? day : latest), null);
}

/**
 * Applications with everything derived from their history. Nothing here is stored.
 * @param {object[]} applications @param {object[]} events rows of application_events
 * @param {{ todayIso: string, coldAfter?: number }} o coldAfter: settings.cold_after_days
 * @returns {Array<object>} each row plus
 *   reached, reply, quietDays (since the last touch, null when no day is known),
 *   cold (in play, silent for more than coldAfter days, nothing planned), conversation (at screen or interview and not cold)
 */
export function trackApplications(applications, events, { todayIso, coldAfter }) {
  const limit = Number(coldAfter) > 0 ? Number(coldAfter) : DEFAULT_COLD_DAYS;
  const byApplication = new Map(); // Map.groupBy is missing on phones from before 2024
  for (const e of live(events)) {
    if (!byApplication.has(e.application_id)) byApplication.set(e.application_id, []);
    byApplication.get(e.application_id).push(e);
  }
  return live(applications).map((a) => {
    const own = byApplication.get(a.id) ?? [];
    const touched = lastTouch(a, own);
    const quietDays = touched ? Math.max(0, diffDays(touched, todayIso)) : null;
    const planned = Boolean(a.next_follow_up_on) && a.next_follow_up_on >= todayIso;
    const cold = IN_PLAY.includes(a.status) && quietDays !== null && quietDays > limit && !planned;
    return {
      ...a, reached: reachedStage(a, own), reply: replyTo(a, own), quietDays, cold,
      conversation: ['screen', 'interview'].includes(a.status) && !cold,
    };
  });
}

/** @returns {{ part: number, whole: number, pct: number|null }} pct is null when the sample is too small to state one */
export const rate = (part, whole) => ({ part, whole, pct: whole >= MIN_SAMPLE ? Math.round((100 * part) / whole) : null });

/**
 * How many got at least as far as each stage. An interview without a screen passed the screen stage too.
 * @param {object[]} tracked from trackApplications()
 * @returns {Array<{ stage: string, count: number, conversion: object|null }>} conversion: rate from the stage before
 */
export function funnelStages(tracked) {
  const counts = STAGES.map((_, i) => tracked.filter((a) => STAGES.indexOf(a.reached) >= i).length);
  return STAGES.map((stage, i) => ({ stage, count: counts[i], conversion: i ? rate(counts[i], counts[i - 1]) : null }));
}

/**
 * Every application counted once, by what came back.
 * @param {object[]} tracked
 */
export function replyStats(tracked) {
  const count = (test) => tracked.filter(test).length;
  const positive = count((a) => a.reply === 'positive');
  const rejected = count((a) => a.reply === 'rejected');
  const unanswered = tracked.filter((a) => !a.reply);
  const withdrawn = unanswered.filter((a) => a.status === 'withdrawn').length;
  const silent = unanswered.filter((a) => a.cold).length;
  return {
    sent: tracked.length, positive, rejected, silent, withdrawn,
    waiting: unanswered.length - withdrawn - silent,
    response: rate(positive + rejected, tracked.length), positiveRate: rate(positive, tracked.length),
  };
}

/**
 * Reply counts by kind of company. Groups nobody applied to are left out, and so is a tier split with one tier.
 * @param {object[]} tracked @param {object[]} companies
 * @returns {{ kind: Array<object>, tier: Array<object> }} each group: { key, ...replyStats }
 */
export function repliesByCompany(tracked, companies) {
  const known = new Map(live(companies).map((c) => [c.id, c]));
  const split = (keys, keyOf) => keys
    .map((key) => ({ key, rows: tracked.filter((a) => keyOf(known.get(a.company_id)) === key) }))
    .filter(({ rows }) => rows.length)
    .map(({ key, rows }) => ({ key, ...replyStats(rows) }));
  const tier = split([1, 2, 3], (c) => c && Number(c.tier));
  return {
    kind: split(['humanoid', 'other', 'unknown'], (c) => (!c ? 'unknown' : c.is_humanoid ? 'humanoid' : 'other')),
    tier: tier.length > 1 ? tier : [],
  };
}
