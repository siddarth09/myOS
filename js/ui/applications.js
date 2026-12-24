/** Application rules and dialogs shared by Career, the dashboard, quick log and the offer flow. */
import { h, nextId } from './dom.js';
import { confirmDialog, dataRow, formModal, toast } from './components/index.js';
import { plural } from '../util/format.js';
import { DEFAULT_COLD_DAYS, trackApplications } from '../core/funnel.js';
import { addDays, diffDays, formatDay, startOfWeek, endOfWeek } from '../util/dates.js';

export const STATUSES = [
  { value: 'applied', label: 'Applied' },
  { value: 'screen', label: 'Screen' },
  { value: 'interview', label: 'Interview' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
];
const IN_PLAY = ['applied', 'screen', 'interview'];
export const FOLLOW_UP_DAYS = 7;

export const statusLabel = (status) => STATUSES.find((s) => s.value === status)?.label ?? status;
/** Still waiting on the company, so follow-ups apply. */
export const inPlay = (application) => IN_PLAY.includes(application.status);
/** Pass rows from trackedApplications(): one that has gone cold no longer asks for a follow-up. */
export const followUpDue = (application, todayIso) => inPlay(application) && !application.cold && Boolean(application.next_follow_up_on) && application.next_follow_up_on <= todayIso;
export const outreachDue = (row, todayIso) => !row.replied && Boolean(row.follow_up_on) && row.follow_up_on <= todayIso;

export const coldAfter = (settings) => Number(settings?.cold_after_days) || DEFAULT_COLD_DAYS;

/** Every application with what core/funnel.js derives from its history: reached, reply, quietDays, cold, conversation. */
export async function trackedApplications(repo, todayIso, query) {
  const [settings, applications, events] = await Promise.all([repo.settings(), repo.list('applications', query), repo.list('application_events')]);
  return trackApplications(applications, events, { todayIso, coldAfter: coldAfter(settings) });
}

/** Applications and messages waiting for a follow-up today. */
export async function followUpsDue(repo, todayIso) {
  const [applications, outreach] = await Promise.all([trackedApplications(repo, todayIso), repo.list('outreach')]);
  return applications.filter((a) => followUpDue(a, todayIso)).length + outreach.filter((o) => outreachDue(o, todayIso)).length;
}

/** "Last contact today" or "12 days since last contact". */
export const quietText = ({ quietDays: n }) => (n === null ? 'No contact logged' : n === 0 ? 'Last contact today' : `${plural(n, 'day')} since last contact`);

/** Interviews before screens, then the longest silence first. */
export const byStageThenQuiet = (a, b) => (b.status === 'interview') - (a.status === 'interview') || (b.quietDays ?? 0) - (a.quietDays ?? 0);

/** "due today", "3 days overdue" or "Tue, Jan 5". */
export function dueText(iso, todayIso) {
  const late = diffDays(iso, todayIso);
  if (late === 0) return 'due today';
  return late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} overdue` : formatDay(iso);
}

const normal = (name) => String(name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** The company with this name, created when it is new. Null for a blank name. */
export async function findOrCreateCompany(repo, name) {
  if (!normal(name)) return null;
  const known = (await repo.list('companies')).find((c) => normal(c.name) === normal(name));
  return known ?? repo.save('companies', { name: name.trim().replace(/\s+/g, ' '), tier: 2, is_humanoid: false });
}

/** Days of an application that follow from a new status. Contact dates never move backwards, and withdrawing is not contact. */
export function statusPatch(application, status, onIso) {
  const contact = application.last_contact_on ?? null;
  return {
    status,
    last_contact_on: status === 'withdrawn' || (contact && contact > onIso) ? contact : onIso,
    next_follow_up_on: IN_PLAY.includes(status) ? addDays(onIso, FOLLOW_UP_DAYS) : null,
  };
}

/** Move an application and log the change. @returns {Promise<() => Promise<void>>} undo */
export async function changeStatus(repo, application, status) {
  // A row not synced yet has no value for columns it never set.
  const { id, status: from, last_contact_on = null, next_follow_up_on = null } = application;
  if (from === status) return async () => {};
  const on = repo.today();
  await repo.save('applications', { id, ...statusPatch(application, status, on) });
  const event = await repo.save('application_events', { application_id: id, status_from: from, status_to: status, happened_on: on });
  return async () => {
    await repo.save('applications', { id, status: from, last_contact_on, next_follow_up_on });
    await repo.remove('application_events', event.id);
  };
}

/** Record a nudge: contact today, next one in a week. @returns {Promise<() => Promise<object>>} undo */
export async function markFollowedUp(repo, application) {
  const { id, last_contact_on = null, next_follow_up_on = null } = application;
  const on = repo.today();
  await repo.save('applications', { id, last_contact_on: on, next_follow_up_on: addDays(on, FOLLOW_UP_DAYS) });
  return () => repo.save('applications', { id, last_contact_on, next_follow_up_on });
}

/** Offer company names while typing, and say when a new one will be created. */
export function companySuggestions(control, companies) {
  const id = nextId('companies');
  const list = h('datalist', { id }, companies.map((c) => h('option', { value: c.name })));
  const note = h('span', { class: 'field-hint', role: 'status' });
  control.setAttribute('list', id);
  control.closest('.field').append(list, note);
  const update = () => {
    const isNew = normal(control.value) && !companies.some((c) => normal(c.name) === normal(control.value));
    note.textContent = isNew ? 'New company. It will be added to your list.' : '';
  };
  control.addEventListener('input', update);
  update();
}

const fail = (message) => { throw new Error(message); };

/**
 * Add an application, or edit one. Resolves when the dialog is open.
 * @param {object} repo @param {object} [application] a row; without an id its values prefill a new one
 */
export async function openApplicationForm(repo, application) {
  const existing = application?.id ? application : null;
  const on = repo.today();
  const [companies, events] = await Promise.all([
    repo.list('companies', { orderBy: 'name' }),
    existing ? repo.list('application_events', { where: { application_id: existing.id }, orderBy: 'happened_on', desc: true }) : [],
  ]);
  const values = {
    status: 'applied', applied_on: on, next_follow_up_on: addDays(on, FOLLOW_UP_DAYS), ...application,
    company: companies.find((c) => c.id === application?.company_id)?.name ?? '',
  };
  const history = existing && h('div', { class: 'span-2 stack stack--sm' });
  const modal = formModal({
    title: existing ? 'Edit application' : 'Add application',
    values,
    submitLabel: existing ? 'Save application' : 'Add application',
    deleteLabel: 'Delete application',
    deleteMessage: 'This removes the application and its history from every device.',
    fields: [
      { name: 'company', label: 'Company', required: true, maxlength: 120 },
      { name: 'role', label: 'Role', required: true, maxlength: 160 },
      { name: 'status', label: 'Status', type: 'select', options: STATUSES, required: true },
      { name: 'applied_on', label: 'Applied on', type: 'date', required: true },
      existing && { name: 'last_contact_on', label: 'Last contact', type: 'date' },
      { name: 'next_follow_up_on', label: 'Follow up on', type: 'date' },
      { name: 'link', label: 'Job link', type: 'url', placeholder: 'https://', wide: true },
      { name: 'notes', label: 'Notes', type: 'textarea' },
      history,
    ],
    onSubmit: async ({ company, ...data }) => {
      if (data.next_follow_up_on && data.next_follow_up_on < data.applied_on) fail('The follow-up is before the day you applied. Pick a later day.');
      if (data.link && !/^https?:\/\//i.test(data.link)) fail('The job link should start with https://');
      const moved = existing && existing.status !== data.status;
      const { id: company_id } = await findOrCreateCompany(repo, company) ?? fail('Type the company name.');
      const row = await repo.save('applications', { ...data, id: existing?.id, company_id });
      if (!existing || moved) {
        await repo.save('application_events', {
          application_id: row.id, status_from: existing?.status ?? null, status_to: data.status, happened_on: existing ? on : data.applied_on,
        });
      }
      toast(existing ? 'Application saved.' : `Application to ${company} added.`, { kind: 'ok' });
    },
    onDelete: existing && (() => repo.remove('applications', existing.id)),
  });

  const { company, status, applied_on: applied, next_follow_up_on: followUp, last_contact_on: contact } = modal.form.elements;
  companySuggestions(company, companies);
  // Dates follow the status and the applied day until they are set by hand.
  const byHand = new Set();
  for (const input of [followUp, contact].filter(Boolean)) input.addEventListener('input', () => byHand.add(input));
  applied.addEventListener('input', () => {
    if (!existing && !byHand.has(followUp) && applied.value && IN_PLAY.includes(status.value)) followUp.value = addDays(applied.value, FOLLOW_UP_DAYS);
  });
  status.addEventListener('change', () => {
    const base = existing && status.value === existing.status ? existing : statusPatch(existing ?? {}, status.value, existing ? on : applied.value || on);
    if (!byHand.has(followUp)) followUp.value = base.next_follow_up_on ?? '';
    if (contact && !byHand.has(contact)) contact.value = base.last_contact_on ?? '';
  });
  if (history) drawHistory(repo, history, events);
  return modal;
}

function drawHistory(repo, host, events) {
  const reload = async () => drawHistory(repo, host, await repo.list('application_events', {
    where: { application_id: events[0].application_id }, orderBy: 'happened_on', desc: true,
  }));
  host.replaceChildren(...(events.length ? [h('h3', null, 'History'), h('div', { class: 'rows' }, events.map((event) => dataRow({
    title: event.status_from ? `${statusLabel(event.status_from)} to ${statusLabel(event.status_to)}` : statusLabel(event.status_to),
    meta: [formatDay(event.happened_on, { month: 'short', day: 'numeric', year: 'numeric' }), event.note].filter(Boolean).join(' · '),
    onEdit: () => formModal({
      title: 'Edit history entry', values: event, submitLabel: 'Save entry',
      fields: [
        { name: 'happened_on', label: 'Happened on', type: 'date', required: true, wide: true },
        { name: 'note', label: 'Note', type: 'textarea' },
      ],
      onSubmit: async (data) => { await repo.save('application_events', { id: event.id, ...data }); await reload(); },
    }),
    onDelete: async () => {
      if (!await confirmDialog({ title: 'Delete this entry?', message: 'The application keeps its current status.', confirmLabel: 'Delete entry', danger: true })) return;
      await repo.remove('application_events', event.id);
      await reload();
    },
  })))] : []));
}

/** Applications and outreach sent this week (Monday to Sunday), against the targets. */
export async function weekCounts(repo, todayIso) {
  const range = { from: startOfWeek(todayIso), to: endOfWeek(todayIso) };
  const [settings, applications, outreach] = await Promise.all([
    repo.settings(),
    repo.list('applications', { ...range, dateField: 'applied_on' }),
    repo.list('outreach', { ...range, dateField: 'sent_on' }),
  ]);
  return {
    applications: applications.length, outreach: outreach.length,
    applicationTarget: settings?.weekly_app_target ?? 0, outreachTarget: settings?.weekly_outreach_target ?? 0,
  };
}

/**
 * The one career thing to do next: follow-ups due, with live conversations ahead of the rest; then a
 * conversation with no next step planned; then the weekly gap.
 * @returns {Promise<{kind:'follow_up'|'target'|'clear', title:string, detail:string, application?:object, outreach?:object}>}
 */
export async function nextCareerAction(repo, todayIso) {
  const [{ offer }, applications, outreach, companies, week] = await Promise.all([
    repo.gateState(), trackedApplications(repo, todayIso), repo.list('outreach'), repo.list('companies'), weekCounts(repo, todayIso),
  ]);
  if (offer) {
    return {
      kind: 'clear', title: 'Offer confirmed',
      detail: [offer.role, offer.company].filter(Boolean).join(' at ') + (offer.start_date ? `. Starts ${formatDay(offer.start_date)}.` : '.'),
    };
  }
  const nameOf = (id) => companies.find((c) => c.id === id)?.name;
  const due = [
    ...applications.filter((a) => followUpDue(a, todayIso)).map((a) => ({ on: a.next_follow_up_on, application: a, who: nameOf(a.company_id) ?? 'the company', what: a.role })),
    ...outreach.filter((o) => outreachDue(o, todayIso)).map((o) => ({ on: o.follow_up_on, outreach: o, who: o.person, what: nameOf(o.company_id) })),
  ].sort((a, b) => Boolean(b.application?.conversation) - Boolean(a.application?.conversation) || (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  if (due.length) {
    const [{ on, who, what, ...subject }] = due;
    const more = due.length > 1 ? `${plural(due.length - 1, 'more follow-up')} waiting` : null;
    return { kind: 'follow_up', title: `Follow up with ${who}`, detail: [what, dueText(on, todayIso), more].filter(Boolean).join(' · '), ...subject };
  }
  const [adrift] = applications.filter((a) => a.conversation && !a.next_follow_up_on).sort(byStageThenQuiet);
  if (adrift) {
    return {
      kind: 'follow_up', title: `Plan the next step with ${nameOf(adrift.company_id) ?? 'the company'}`, application: adrift,
      detail: [adrift.role, statusLabel(adrift.status), quietText(adrift), 'no follow-up set'].filter(Boolean).join(' · '),
    };
  }
  const gaps = [
    [week.applicationTarget - week.applications, 'application'],
    [week.outreachTarget - week.outreach, 'outreach message'],
  ].filter(([n]) => n > 0).map(([n, noun]) => plural(n, noun));
  if (gaps.length) return { kind: 'target', title: `Send ${gaps.join(' and ')}`, detail: 'Still to go this week, by Sunday' };
  return { kind: 'clear', title: 'Career is on track', detail: 'Weekly targets are met and nothing needs a follow-up.' };
}
