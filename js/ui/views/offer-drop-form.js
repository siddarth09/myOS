/** The confirm step: what was read from the letter, checked and corrected by Sid. */
import { h, field, formData, nextId } from '../dom.js';
import { button, icon, panel, submitForm } from '../components/index.js';
import { companySuggestions, statusLabel } from '../applications.js';
import { GOAL_SHORT } from '../routes.js';
import { formatDay, nextPayday, isValidIso } from '../../util/dates.js';
import { FIELDS } from './offer-drop-read.js';

/** Below this, a value is flagged for checking. */
const SURE = 0.75;
const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'INR', 'CHF', 'NOK', 'SEK', 'DKK', 'JPY', 'KRW', 'CNY', 'SGD', 'AUD'];
const PERIODS = [{ value: 'year', label: 'per year' }, { value: 'month', label: 'per month' }, { value: 'hour', label: 'per hour' }];
const LONG_DAY = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };

const simple = (s) => String(s ?? '').toLowerCase().replace(/\b(inc|llc|ltd|limited|corp|gmbh|plc)\b/g, '').replace(/[^a-z0-9]/g, '');
const STAGE = ['withdrawn', 'rejected', 'applied', 'screen', 'interview', 'offer'];

/** The application a letter most likely answers: same company, then closest role, then furthest along. */
export function matchApplication(applications, company, role) {
  const name = simple(company);
  if (!name) return null;
  const words = new Set(String(role ?? '').toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const overlap = (a) => (String(a.role ?? '').toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => words.has(w)).length;
  return applications.filter((a) => simple(a.company) === name)
    .sort((a, b) => overlap(b) - overlap(a) || STAGE.indexOf(b.status) - STAGE.indexOf(a.status))[0] ?? null;
}

/** The fields shared by confirming an offer and editing one. */
export function offerFields(values) {
  const currencies = CURRENCIES.includes(values.currency ?? 'USD') ? CURRENCIES : [values.currency, ...CURRENCIES];
  return [
    { name: 'company', label: 'Company', required: true, maxlength: 200, wide: true },
    { name: 'role', label: 'Role', required: true, maxlength: 200, wide: true },
    { name: 'start_date', label: 'Start date', type: 'date', wide: true, hint: 'Sets when savings for the bike and the trek begin. Leave it empty if it is not agreed yet.' },
    { name: 'salary_amount', label: 'Base salary', type: 'number', min: 0, step: 'any' },
    { name: 'salary_period', label: 'Pay period', type: 'select', options: PERIODS },
    { name: 'currency', label: 'Currency', type: 'select', options: currencies },
    { name: 'notes', label: 'Bonus, equity and other terms', type: 'textarea', rows: 2 },
  ];
}

/** Form values as offer columns. A period without an amount means nothing. */
export const offerColumns = ({ company, role, start_date, salary_amount, salary_period, currency, notes }) => (
  { company, role, start_date, salary_amount, salary_period: salary_amount === null ? null : salary_period, currency, notes }
);

/** Mark a field in words, with an icon and a border, until it is touched. */
function flag(label, text) {
  const id = nextId('flag');
  const control = label.control;
  const note = h('span', { class: 'field-flag', id }, icon('alert', 16), text);
  label.classList.add('field--low');
  label.append(note);
  control.setAttribute('aria-describedby', [control.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
  control.addEventListener('input', () => { label.classList.remove('field--low'); note.remove(); }, { once: true });
}

/**
 * @param {object} o
 * @param {object} o.draft the letter, what was read, and the values typed so far
 * @param {object[]} o.applications with `company` names  @param {object[]} o.companies
 * @param {object[]} o.sealed goals that confirming will open
 * @param {(values: object) => void} o.onChange keeps the draft up to date
 * @param {(offer: object, applicationId: string|null) => Promise<void>} o.onConfirm
 */
export function confirmForm({ draft, applications, companies, sealed, letterUrl, onChange, onConfirm, onStartOver, onRetry }) {
  const { reading, values } = draft;
  const form = h('form', { class: 'form-grid', 'aria-label': 'Offer details' });
  let unsure = 0;
  for (const spec of offerFields(values)) {
    const label = field({ ...spec, value: values[spec.name] });
    if (spec.wide || spec.type === 'textarea') label.classList.add('span-2');
    form.append(label);
    const read = reading?.fields?.[spec.name];
    if (!read || draft.checked?.includes(spec.name)) continue;
    // Period and currency hold defaults; without a salary there is nothing to check in them.
    if (spec.type === 'select' && reading.fields.salary_amount.value === null) continue;
    if (read.value === null) flag(label, spec.type === 'select' ? 'Not found in the letter. Check that this is right.' : `Not found in the letter.${spec.required ? ' Please fill it in.' : ''}`);
    else if (read.confidence < SURE) flag(label, 'Check this against the letter. It may be misread.');
    else continue;
    unsure++;
  }

  const pick = applications.length > 0 && field({
    label: 'Which application is this?', name: 'application_id', type: 'select', value: values.application_id ?? '',
    options: [{ value: '', label: 'Not in my pipeline' },
      ...applications.map((a) => ({ value: a.id, label: `${a.company}, ${a.role ?? 'no role'} (${statusLabel(a.status)})` }))],
    hint: 'It moves to Offer when you confirm.',
  });
  if (pick) {
    pick.classList.add('span-2');
    form.append(pick);
  }

  const effects = h('ul', { class: 'offer-effects' });
  const submit = button({ label: 'Confirm offer', kind: 'violet', type: 'submit', icon: 'offer' });
  form.append(h('div', { class: 'span-2 offer-commit' }, effects, h('div', { class: 'btn-row' }, submit, button({ label: draft.letter ? 'Use a different letter' : 'Start over', onClick: () => { onStartOver(); } }))));
  companySuggestions(form.elements.company, companies);

  let pickedByHand = Boolean(draft.pickedByHand);
  const drawEffects = () => {
    const start = form.elements.start_date.value;
    effects.replaceChildren(...[
      sealed.length ? `Opens ${sealed.length} ${sealed.length === 1 ? 'goal' : 'goals'}: ${sealed.map((g) => GOAL_SHORT[g.key] ?? g.title).join(', ')}.` : 'Your goals are already open and stay open.',
      isValidIso(start) ? `Bike and trek savings start on ${formatDay(nextPayday(start), LONG_DAY)}, your first payday.` : 'Savings wait until there is a start date.',
      'Training plans for the half marathon and Everest begin tomorrow.',
    ].map((text) => h('li', null, text)));
  };
  form.addEventListener('input', (e) => {
    if (e.target.name === 'application_id') pickedByHand = true;
    else if (['company', 'role'].includes(e.target.name) && pick && !pickedByHand) {
      form.elements.application_id.value = matchApplication(applications, form.elements.company.value, form.elements.role.value)?.id ?? '';
    }
    drawEffects();
    onChange(formData(form), { touched: e.target.name, pickedByHand });
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    await submitForm(form, submit, (data) => onConfirm(offerColumns(data), data.application_id ?? null));
  });
  drawEffects();

  const found = reading?.fields ? FIELDS.filter((f) => reading.fields[f].value !== null).length : 0;
  const summary = reading?.fields
    ? `${reading.method === 'ai' ? 'AI read' : 'Read'} ${found} of ${FIELDS.length} details from the letter. ${unsure ? `${unsure} ${unsure === 1 ? 'needs' : 'need'} a check, marked below.` : 'Compare them with the letter before you confirm.'}`
    : null;
  const letter = draft.letter && h('div', { class: 'split offer-letter' },
    h('span', { class: 'cluster offer-letter-name' }, icon('offer', 20), h('span', null, draft.letter.name)),
    letterUrl && h('a', { class: 'btn btn--ghost btn--sm', href: letterUrl, target: '_blank', rel: 'noopener' }, icon('external', 18), 'Open letter'));

  return panel({ title: 'Check the details', class: 'offer-form' },
    letter,
    summary && h('p', { class: 'muted' }, summary),
    [reading?.notice, draft.saveProblem].filter(Boolean).map((text) => h('div', { class: 'banner banner--warn' }, h('span', { class: 'offer-notice' }, icon('alert', 20), h('span', null, text)),
      text === reading?.notice && reading.retry && onRetry && button({ label: 'Try reading again', small: true, onClick: () => { onRetry(); } }))),
    form);
}
