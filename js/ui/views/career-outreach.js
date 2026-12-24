/** The outreach log and the target company list. */
import { h } from '../dom.js';
import { badge, button, dataRow, emptyState, formModal, icon, panel, toast } from '../components/index.js';
import { FOLLOW_UP_DAYS, companySuggestions, dueText, findOrCreateCompany, outreachDue } from '../applications.js';
import { addDays, formatDay } from '../../util/dates.js';

const CHANNELS = [
  { value: 'linkedin', label: 'LinkedIn' }, { value: 'email', label: 'Email' },
  { value: 'referral', label: 'Referral' }, { value: 'event', label: 'Event' },
];
const FIRST_ROWS = 6;

export const markOutreachFollowedUp = (repo, row) => repo.save('outreach', { id: row.id, follow_up_on: addDays(repo.today(), FOLLOW_UP_DAYS) });

const fail = (message) => { throw new Error(message); };

/** @param {object} repo @param {object[]} companies @param {object} [row] */
export function openOutreachForm(repo, companies, row) {
  const on = repo.today();
  const modal = formModal({
    title: row ? 'Edit outreach' : 'Log outreach',
    submitLabel: row ? 'Save outreach' : 'Log outreach',
    deleteLabel: 'Delete outreach',
    values: { channel: 'linkedin', sent_on: on, follow_up_on: addDays(on, FOLLOW_UP_DAYS), ...row, company: companies.find((c) => c.id === row?.company_id)?.name ?? '' },
    fields: [
      { name: 'person', label: 'Person', required: true, maxlength: 120 },
      { name: 'company', label: 'Company', maxlength: 120 },
      { name: 'channel', label: 'Channel', type: 'select', options: CHANNELS },
      { name: 'sent_on', label: 'Sent on', type: 'date', required: true },
      { name: 'follow_up_on', label: 'Follow up on', type: 'date' },
      { name: 'replied', label: 'They replied', type: 'checkbox' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSubmit: async ({ company, ...data }) => {
      if (data.follow_up_on && data.follow_up_on < data.sent_on) fail('The follow-up is before the day you sent it. Pick a later day.');
      const known = await findOrCreateCompany(repo, company);
      await repo.save('outreach', { ...data, id: row?.id, company_id: known?.id ?? null });
      toast(row ? 'Outreach saved.' : `Message to ${data.person} logged.`, { kind: 'ok' });
    },
    onDelete: row && (() => repo.remove('outreach', row.id)),
  });
  const { company, sent_on: sent, follow_up_on: followUp, replied } = modal.form.elements;
  companySuggestions(company, companies);
  let byHand = Boolean(row);
  followUp.addEventListener('input', () => { byHand = true; });
  sent.addEventListener('input', () => { if (!byHand && !replied.checked && sent.value) followUp.value = addDays(sent.value, FOLLOW_UP_DAYS); });
  replied.addEventListener('change', () => { if (replied.checked) followUp.value = ''; });
  return modal;
}

async function markReplied(repo, row) {
  try {
    await repo.save('outreach', { id: row.id, replied: true, follow_up_on: null });
    toast(`${row.person} replied. Nice.`, {
      kind: 'ok', actionLabel: 'Undo', onAction: () => repo.save('outreach', { id: row.id, replied: false, follow_up_on: row.follow_up_on ?? null }),
    });
  } catch (err) {
    toast(err.message || 'That did not save. Try again.', { kind: 'error' });
  }
}

/** Rows past the first few stay folded away until asked for. */
function longList(rows, key, noun) {
  if (rows.length <= FIRST_ROWS) return h('div', { class: 'rows' }, rows);
  const list = h('div', { class: 'rows' }, open.has(key) ? rows : rows.slice(0, FIRST_ROWS));
  const more = !open.has(key) && button({
    label: `Show all ${rows.length} ${noun}`, small: true,
    onClick: () => { open.add(key); list.append(...rows.slice(FIRST_ROWS)); more.remove(); rows[FIRST_ROWS].querySelector('button')?.focus(); },
  });
  return h('div', { class: 'stack stack--sm' }, list, more && h('div', null, more));
}
const open = new Set();

export function outreachPanel({ outreach, companies, nameOf, today }, repo) {
  const add = () => openOutreachForm(repo, companies);
  const replies = outreach.filter((o) => o.replied).length;
  return panel({ title: 'Outreach', actions: [{ label: 'Log outreach', icon: 'plus', onClick: add }] },
    outreach.length > 0 && h('p', { class: 'muted small' }, `${outreach.length} sent, ${replies} ${replies === 1 ? 'reply' : 'replies'}`),
    outreach.length === 0 ? emptyState({ title: 'No outreach yet', body: 'Message one person at a company you want to join, then log it here to get a follow-up reminder.' })
      : longList(outreach.map((o) => {
        const due = outreachDue(o, today);
        const when = o.replied || !o.follow_up_on ? null : due ? `follow-up ${dueText(o.follow_up_on, today)}` : `follow up ${formatDay(o.follow_up_on)}`;
        return dataRow({
          title: o.person, due,
          meta: [nameOf(o.company_id), CHANNELS.find((c) => c.value === o.channel)?.label, o.sent_on && `sent ${formatDay(o.sent_on, { month: 'short', day: 'numeric' })}`, when].filter(Boolean).join(' · '),
          badge: o.replied ? badge('Replied', 'ok') : null,
          value: o.replied ? null : button({ label: 'Replied', small: true, onClick: () => markReplied(repo, o) }),
          onEdit: () => openOutreachForm(repo, companies, o),
        });
      }), 'outreach', 'messages'));
}

function openCompanyForm(repo, company, inUse) {
  formModal({
    title: company ? 'Edit company' : 'Add company', values: { tier: 2, ...company }, submitLabel: company ? 'Save company' : 'Add company', deleteLabel: 'Delete company',
    deleteMessage: inUse ? `${inUse} ${inUse === 1 ? 'entry uses' : 'entries use'} this company and will show "No company".` : undefined,
    fields: [
      { name: 'name', label: 'Name', required: true, maxlength: 120 },
      { name: 'tier', label: 'Priority', type: 'select', options: [{ value: 1, label: '1, first choice' }, { value: 2, label: '2, strong fit' }, { value: 3, label: '3, backup' }] },
      { name: 'website', label: 'Website', type: 'url', placeholder: 'https://', wide: true },
      { name: 'is_humanoid', label: 'Builds humanoid robots', type: 'checkbox', wide: true },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSubmit: async (data) => {
      const clash = (await repo.list('companies')).some((c) => c.id !== company?.id && c.name.trim().toLowerCase() === data.name.toLowerCase());
      if (clash) fail(`${data.name} is already on your list.`);
      await repo.save('companies', { ...data, tier: Number(data.tier), id: company?.id });
      toast(`${data.name} saved.`, { kind: 'ok' });
    },
    onDelete: company && (() => repo.remove('companies', company.id)),
  });
}

export function companiesPanel({ companies, applications, outreach }, repo) {
  const used = (id) => applications.filter((a) => a.company_id === id).length;
  const sorted = [...companies].sort((a, b) => a.tier - b.tier || (a.name < b.name ? -1 : 1));
  return panel({ title: 'Target companies', class: 'panel--flat', actions: [{ label: 'Add company', icon: 'plus', onClick: () => openCompanyForm(repo) }] },
    sorted.length === 0 ? emptyState({ title: 'No companies yet', body: 'Add the places you would like to work, so applications and outreach can point at them.' })
      : h('div', { class: 'company-grid' }, sorted.map((c) => {
        const n = used(c.id);
        return h('div', { class: 'company' },
          h('button', { type: 'button', class: 'company-open', 'aria-label': `Edit ${c.name}`, on: { click: () => openCompanyForm(repo, c, n + outreach.filter((o) => o.company_id === c.id).length) } },
            h('span', { class: 'cluster' }, h('span', { class: 'app-company' }, c.name), c.tier === 1 && badge('First choice', 'cyan')),
            h('span', { class: 'muted small' }, [n ? `${n} ${n === 1 ? 'application' : 'applications'}` : 'Not applied yet', c.is_humanoid && 'humanoids'].filter(Boolean).join(' · '))),
          c.website && h('a', { class: 'btn btn--icon', href: c.website, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${c.name} website, opens in a new tab` }, icon('external', 18)));
      })));
}
