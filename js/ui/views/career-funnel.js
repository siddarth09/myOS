/** How the search converts: stages reached, what came back, and which kind of company answers. */
import { h } from '../dom.js';
import { panel, stat } from '../components/index.js';
import { statusLabel } from '../applications.js';
import { MIN_SAMPLE, funnelStages, repliesByCompany, replyStats } from '../../core/funnel.js';
import { plural } from '../../util/format.js';

const GROUPS = {
  humanoid: 'Humanoid companies', other: 'Other companies', unknown: 'No company set',
  1: 'First choice', 2: 'Strong fit', 3: 'Backup',
};
const share = ({ part, whole, pct }) => (pct === null ? `${part} of ${whole}` : `${pct}%`);

/** The numbers in words. */
function summary(stages, replies, coldDays) {
  const [, , interview, offer] = stages.map((s) => s.count);
  const { sent, positive, rejected, waiting, silent } = replies;
  if (!positive && !rejected) return `${plural(sent, 'application')} sent and no reply yet. ${silent ? `${silent} ${silent === 1 ? 'has' : 'have'} been silent for more than ${coldDays} days.` : 'Most replies take a week or more.'}`;
  const got = positive
    ? `${positive} of ${plural(sent, 'application')} led to a conversation${interview ? ` and ${interview} reached an interview` : ''}${offer ? `, with ${plural(offer, 'offer')}` : ''}.`
    : `None of ${plural(sent, 'application')} has led to a conversation yet.`;
  const rest = [
    rejected && `${rejected} said no outright`,
    waiting && `${waiting} ${waiting === 1 ? 'is' : 'are'} still waiting`,
    silent && `${silent} never answered in ${coldDays} days`,
  ].filter(Boolean);
  const list = rest.length > 1 ? `${rest.slice(0, -1).join(', ')} and ${rest.at(-1)}` : rest[0];
  return list ? `${got} ${list}.` : got;
}

/** One bar per stage on a shared baseline, with the share that moved on written beside it. */
function stageBars(stages) {
  const most = stages[0].count;
  return h('ol', { class: 'funnel' }, stages.map(({ stage, count, conversion }) => h('li', { class: 'funnel-row' },
    h('span', { class: 'funnel-name' }, statusLabel(stage)),
    h('span', { class: 'funnel-track', 'aria-hidden': 'true' }, count > 0 && h('span', { class: 'funnel-bar', style: { width: `${(100 * count) / most}%` } })),
    h('span', { class: 'funnel-count num' }, count),
    h('span', { class: 'funnel-note muted small' }, conversion && conversion.whole > 0 ? `${share(conversion)} got here` : ''))));
}

function groupTable({ kind, tier }) {
  const row = (g) => h('tr', null, h('th', { scope: 'row' }, GROUPS[g.key]),
    [g.sent, g.positive, g.rejected].map((n) => h('td', { class: 'num' }, n)),
    h('td', { class: 'num' }, g.response.pct === null ? h('span', { class: 'muted' }, 'Too few') : `${g.response.pct}%`));
  const body = (rows) => rows.length > 0 && h('tbody', null, rows.map(row));
  const small = [...kind, ...tier].some((g) => g.response.pct === null);
  return h('div', { class: 'stack stack--sm' },
    h('table', { class: 'table reply-table' },
      h('caption', { class: 'sr-only' }, 'Replies by kind of company'),
      h('thead', null, h('tr', null, ['Company', 'Sent', 'Positive', 'Said no', 'Replied'].map((t, i) => h('th', { scope: 'col', class: i ? 'num' : null }, t)))),
      body(kind), body(tier)),
    small && h('p', { class: 'muted small' }, `Too few: under ${MIN_SAMPLE} sent, so a percentage would mislead.`));
}

/** @param {object} data from career.js load() */
export function funnelPanel({ applications, companies, coldDays }) {
  if (!applications.length) return null;
  const stages = funnelStages(applications);
  const replies = replyStats(applications);
  const ofSent = (r) => `${r.part} of ${r.whole}`;
  const headline = (label, r) => stat({ label, value: r.pct === null ? r.part : `${r.pct}%`, note: r.pct === null ? `of ${r.whole}` : ofSent(r) });
  return panel({ title: 'How the search is going', class: 'career-funnel' },
    h('p', { class: 'funnel-summary' }, summary(stages, replies, coldDays)),
    h('div', { class: 'grid-12' },
      h('div', { class: 'col-6 stack' },
        h('h3', null, 'Furthest stage reached'), stageBars(stages),
        h('p', { class: 'muted small' }, 'An application counts at every stage it got to, even if it was rejected later.')),
      h('div', { class: 'col-6 stack' },
        h('h3', null, 'Replies'),
        h('div', { class: 'stat-row' },
          headline('Any reply', replies.response), headline('Positive', replies.positiveRate),
          stat({ label: 'Said no', value: replies.rejected, note: 'without a conversation' })),
        groupTable(repliesByCompany(applications, companies)))));
}
