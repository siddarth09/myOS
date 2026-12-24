/** The applications that matter most: live conversations, conversations gone quiet, and everything else gone cold. */
import { h } from '../dom.js';
import { badge, button, formModal, openModal, panel, toast } from '../components/index.js';
import {
  FOLLOW_UP_DAYS, byStageThenQuiet, changeStatus, dueText, followUpDue, markFollowedUp, openApplicationForm, quietText, statusLabel,
} from '../applications.js';
import { attempt } from '../live.js';
import { addDays, formatDay } from '../../util/dates.js';
import { plural } from '../../util/format.js';

const FIRST_COLD = 6;

/** Run a change that returns its own undo, and offer it. */
async function undoable(work, message) {
  let undo;
  if (await attempt(async () => { undo = await work(); })) toast(message, { kind: 'ok', actionLabel: 'Undo', onAction: () => attempt(undo) });
}

export const followedUp = (repo, a) => undoable(() => markFollowedUp(repo, a), `${a.company}: contact logged. Next follow-up in a week.`);

/** Closing asks one thing, because a no is a reply and silence is not. */
function closeApplication(repo, a) {
  const close = (status, said) => { modal.close(); return undoable(() => changeStatus(repo, a, status), `${a.company} closed: ${said}.`); };
  const modal = openModal({
    title: `Close ${a.company}?`,
    body: h('p', { class: 'muted' }, 'A no counts as a reply in your response rate. Silence does not.'),
    actions: [
      { label: 'They said no', onClick: () => close('rejected', 'they said no') },
      { label: 'No reply, stop waiting', kind: 'primary', onClick: () => close('withdrawn', 'no reply') },
    ],
  });
}

function planFollowUp(repo, a) {
  const on = repo.today();
  formModal({
    title: `Next follow-up with ${a.company}`, submitLabel: 'Set follow-up', values: { next_follow_up_on: a.next_follow_up_on ?? addDays(on, FOLLOW_UP_DAYS) },
    fields: [{ name: 'next_follow_up_on', label: 'Follow up on', type: 'date', required: true, min: on, wide: true }],
    onSubmit: async (data) => {
      await repo.save('applications', { id: a.id, ...data });
      toast(`Follow-up with ${a.company} set for ${formatDay(data.next_follow_up_on)}.`, { kind: 'ok' });
    },
  });
}

const act = (label, a, onClick, kind) => {
  const el = button({ label, small: true, kind, onClick });
  el.setAttribute('aria-label', `${label}: ${a.company}, ${a.role ?? 'application'}`);
  el.dataset.focus = `${label}-${a.id}`;
  return el;
};

function personRow(repo, a, { note, actions }) {
  return h('div', { class: 'row person-row' },
    h('button', { type: 'button', class: 'app-open', dataset: { focus: `person-${a.id}` }, on: { click: () => openApplicationForm(repo, a) } },
      h('span', { class: 'cluster' }, h('span', { class: 'app-company' }, a.company), a.status !== 'applied' && badge(statusLabel(a.status), a.cold ? undefined : 'cyan')),
      h('span', { class: 'muted small' }, a.role), h('span', { class: 'small person-note' }, note)),
    h('div', { class: 'btn-row' }, actions));
}

const coldRow = (repo) => (a) => personRow(repo, a, {
  note: quietText(a),
  actions: [act('Followed up', a, () => followedUp(repo, a)), act('Close', a, () => closeApplication(repo, a))],
});

/** Screens and interviews still going, with the next step for each. */
export function conversationsPanel({ applications, today }, repo) {
  const rows = applications.filter((a) => a.conversation).sort(byStageThenQuiet);
  if (!rows.length) return null;
  return panel({ title: `Active conversations (${rows.length})`, class: 'career-live' }, h('div', { class: 'rows' }, rows.map((a) => {
    const due = followUpDue(a, today);
    const next = !a.next_follow_up_on ? h('span', { class: 'text-due' }, 'no follow-up set')
      : h('span', { class: due ? 'text-due' : null }, due ? `follow-up ${dueText(a.next_follow_up_on, today)}` : `follow up ${formatDay(a.next_follow_up_on)}`);
    return personRow(repo, a, {
      note: [quietText(a), ' · ', next],
      actions: [
        act('Followed up', a, () => followedUp(repo, a)),
        act(a.next_follow_up_on ? 'Change date' : 'Set follow-up', a, () => { planFollowUp(repo, a); }, a.next_follow_up_on ? 'ghost' : 'primary'),
      ],
    });
  })));
}

/** They talked to him once, so one more message is worth more than a new application. */
export function worthPanel({ applications }, repo) {
  const rows = applications.filter((a) => a.cold && a.status !== 'applied').sort(byStageThenQuiet);
  if (!rows.length) return null;
  return panel({ title: `Worth one more message (${rows.length})` },
    h('p', { class: 'muted small' }, 'They spoke to you, then it went quiet. Send one more message, or close it.'),
    h('div', { class: 'rows' }, rows.map(coldRow(repo))));
}

/** Cold applications, the most recent silence first. */
export function coldList(rows, ui) {
  const sorted = [...rows].sort((a, b) => a.quietDays - b.quietDays);
  const shown = ui.expanded.has('cold') ? sorted : sorted.slice(0, FIRST_COLD);
  const list = h('div', { class: 'rows cold-rows' }, shown.map(coldRow(ui.repo)));
  if (shown.length === sorted.length) return list;
  const more = button({
    label: `Show all ${sorted.length} cold`, small: true,
    onClick: () => {
      ui.expanded.add('cold');
      const rest = sorted.slice(FIRST_COLD).map(coldRow(ui.repo));
      list.append(...rest);
      more.remove();
      rest[0].querySelector('button').focus();
    },
  });
  return h('div', { class: 'stack stack--sm' }, list, h('div', null, more));
}

export const coldNote = (coldDays) => `No contact for more than ${plural(coldDays, 'day')} and no follow-up planned. One comes back when you follow up, change its status or set a follow-up date.`;
