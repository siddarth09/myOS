/** The pipeline: columns by status on a laptop, a filterable list on a phone. */
import { h, mount } from '../dom.js';
import { badge, button, emptyState, panel, toast } from '../components/index.js';
import { STATUSES, changeStatus, dueText, followUpDue, inPlay, openApplicationForm, quietText, statusLabel } from '../applications.js';
import { coldList, coldNote } from './career-people.js';
import { diffDays, formatDay } from '../../util/dates.js';

const wide = matchMedia('(min-width: 900px)');
const FIRST_CARDS = 5;
const FIRST_ROWS = 10;
const EMPTY = {
  applied: 'Nothing waiting.', screen: 'No screens yet.', interview: 'No interviews yet.',
  offer: 'Offers land here.', rejected: 'None.', withdrawn: 'None.',
};

/** @param {object} data from career.js load() @param {{ filter: string, query: string, expanded: Set<string>, repo: object, navigate: Function, cleanup?: Function }} ui */
export function pipeline(data, ui) {
  const { applications } = data;
  const host = h('div');
  const nothing = () => emptyState({
    title: 'No applications yet',
    body: 'Add the first role you applied to. The company list below has places to start.',
    actionLabel: 'Add your first application', onAction: () => openApplicationForm(ui.repo),
  });
  const draw = () => mount(host, !applications.length ? nothing() : wide.matches ? board(data, ui) : list(data, ui));
  wide.addEventListener('change', draw);
  ui.cleanup = () => wide.removeEventListener('change', draw);
  draw();
  return panel({ title: 'Pipeline', class: 'panel--flat' }, host);
}

async function move(application, status, { repo, navigate }) {
  if (application.status === status) return;
  try {
    const undo = await changeStatus(repo, application, status);
    if (status === 'offer') toast(`${application.company} moved to Offer.`, { kind: 'ok', actionLabel: 'Drop offer letter', onAction: () => navigate('offer', { application: application.id }) });
    else {
      toast(`${application.company} moved to ${statusLabel(status)}.`, {
        kind: 'ok', actionLabel: 'Undo', onAction: () => undo().catch((err) => toast(err.message, { kind: 'error' })),
      });
    }
  } catch (err) {
    toast(err.message || 'The status did not change. Try again.', { kind: 'error' });
  }
}

/** Works by keyboard, touch and screen reader; dragging is only a shortcut for it. */
function statusSelect(application, ui) {
  const select = h('select', {
    class: 'input status-select', 'aria-label': `Status of ${application.role ?? 'application'} at ${application.company}`,
    dataset: { focus: `status-${application.id}` }, on: { change: () => move(application, select.value, ui) },
  }, STATUSES.map((s) => h('option', { value: s.value }, s.label)));
  select.value = application.status;
  return select;
}

function age(a, today) {
  if (inPlay(a) && a.quietDays !== null && a.last_contact_on && a.last_contact_on > a.applied_on) return quietText(a);
  if (!a.applied_on) return null;
  const days = diffDays(a.applied_on, today);
  if (days < 0 || days > 60) return `Applied ${formatDay(a.applied_on, { month: 'short', day: 'numeric' })}`;
  return days === 0 ? 'Applied today' : `Applied ${days} ${days === 1 ? 'day' : 'days'} ago`;
}

const followUp = (a, today) => {
  if (!inPlay(a) || !a.next_follow_up_on) return null;
  return followUpDue(a, today) ? badge(`Follow-up ${dueText(a.next_follow_up_on, today)}`, 'warn')
    : h('span', { class: 'muted small' }, `Follow up ${formatDay(a.next_follow_up_on)}`);
};

const matches = (query) => {
  const q = query.trim().toLowerCase();
  return (a) => `${a.company} ${a.role ?? ''}`.toLowerCase().includes(q);
};

/** Typing filters what is below it; the field itself is never redrawn, so it keeps its caret. */
const searchBox = (ui, onInput) => h('input', {
  class: 'input career-search', type: 'search', placeholder: 'Company or role', 'aria-label': 'Search applications', value: ui.query,
  dataset: { focus: 'search' }, on: { input: (e) => { ui.query = e.currentTarget.value; onInput(); } },
});

const openButton = (a, ui, ...content) => h('button', {
  type: 'button', class: 'app-open', dataset: { focus: `open-${a.id}` }, on: { click: () => openApplicationForm(ui.repo, a) },
}, content);

function board(data, ui) {
  const host = h('div', { class: 'stack' });
  const drawBoard = () => {
    const found = data.applications.filter(matches(ui.query));
    const cold = found.filter((a) => a.cold);
    mount(host, columns(found.filter((a) => !a.cold), data.today, ui, drawBoard),
      cold.length > 0 && h('section', { class: 'stack stack--sm cold-section', 'aria-label': 'Gone cold' },
        h('h3', null, `Gone cold (${cold.length})`), h('p', { class: 'muted small' }, coldNote(data.coldDays)), coldList(cold, ui)));
  };
  drawBoard();
  return h('div', { class: 'stack' }, data.applications.length > 5 && searchBox(ui, drawBoard), host);
}

function columns(applications, today, ui, redraw) {
  let dragged = null;
  const card = (a) => h('article', {
    class: 'board-card', draggable: 'true',
    on: {
      dragstart: (e) => { dragged = a; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', a.company); },
      dragend: () => { dragged = null; },
    },
  },
  openButton(a, ui, h('span', { class: 'app-company' }, a.company), h('span', { class: 'muted small' }, a.role)),
  h('span', { class: 'muted small' }, age(a, today)), followUp(a, today), statusSelect(a, ui));

  return h('div', { class: 'board career-board', tabindex: '0', role: 'group', 'aria-label': 'Applications by status' }, STATUSES.map(({ value, label }) => {
    const mine = applications.filter((a) => a.status === value).sort((a, b) => followUpDue(b, today) - followUpDue(a, today));
    const open = ui.expanded.has(value);
    const toggle = mine.length > FIRST_CARDS && button({
      label: open ? 'Show fewer' : `Show all ${mine.length}`, small: true,
      onClick: () => {
        if (open) ui.expanded.delete(value); else ui.expanded.add(value);
        redraw();
        document.querySelector(`[data-focus="more-${value}"]`)?.focus({ preventScroll: true });
      },
    });
    if (toggle) toggle.dataset.focus = `more-${value}`;
    const col = h('section', {
      class: 'board-col', 'aria-label': `${label}, ${mine.length}`,
      on: {
        dragover: (e) => { if (dragged && dragged.status !== value) { e.preventDefault(); col.classList.add('is-over'); } },
        dragleave: (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('is-over'); },
        drop: (e) => { e.preventDefault(); col.classList.remove('is-over'); if (dragged) move(dragged, value, ui); },
      },
    },
    h('div', { class: 'board-col-head' }, h('h3', null, label), h('span', { class: 'muted num' }, mine.length)),
    mine.length ? (open ? mine : mine.slice(0, FIRST_CARDS)).map(card) : h('p', { class: 'muted small board-empty' }, ui.query.trim() ? 'No match.' : EMPTY[value]),
    toggle);
    return col;
  }));
}

function list({ applications, today, coldDays }, ui) {
  const filters = [
    { value: 'open', label: 'In play', test: (a) => inPlay(a) && !a.cold },
    { value: 'due', label: 'Due', test: (a) => followUpDue(a, today) },
    { value: 'cold', label: 'Cold', test: (a) => a.cold },
    ...STATUSES.map(({ value, label }) => ({ value, label, test: (a) => a.status === value && !a.cold })),
    { value: 'all', label: 'All', test: () => true },
  ].map((f) => ({ ...f, count: applications.filter(f.test).length })).filter((f) => f.count || ['open', 'all'].includes(f.value) || f.value === ui.filter);
  const rows = h('div', { class: 'rows', 'aria-live': 'polite' });
  const chips = h('div', { class: 'scroll-x filter-row', role: 'group', 'aria-label': 'Filter by status' });

  const drawRows = () => {
    const { test, label } = filters.find((f) => f.value === ui.filter);
    const shown = applications.filter((a) => test(a) && matches(ui.query)(a));
    if (ui.filter === 'cold' && shown.length) {
      mount(rows, h('p', { class: 'muted small' }, coldNote(coldDays)), coldList(shown, ui));
      return;
    }
    const key = `list-${ui.filter}`;
    const open = ui.expanded.has(key) || shown.length <= FIRST_ROWS + 2;
    mount(rows, shown.length ? (open ? shown : shown.slice(0, FIRST_ROWS)).map((a) => h('div', { class: 'row app-row' },
      openButton(a, ui, h('span', { class: 'app-company' }, a.company),
        h('span', { class: 'muted small' }, [a.role, age(a, today)].filter(Boolean).join(' · ')), followUp(a, today)),
      statusSelect(a, ui))) : emptyState({
      body: ui.query.trim() ? `Nothing in "${label}" matches that search.` : `No applications in "${label}".`,
      actionLabel: ui.filter === 'all' && !ui.query.trim() ? null : 'Show all',
      onAction: () => { ui.filter = 'all'; ui.query = ''; search.value = ''; drawChips(); drawRows(); },
    }), !open && h('div', { class: 'more-row' }, button({
      label: `Show all ${shown.length}`, small: true,
      onClick: () => { ui.expanded.add(key); drawRows(); rows.children[FIRST_ROWS]?.querySelector('button')?.focus(); },
    })));
  };
  const drawChips = () => mount(chips, filters.map((f) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(f.value === ui.filter), dataset: { focus: `filter-${f.value}` },
    on: { click: (e) => { ui.filter = f.value; for (const c of chips.children) c.setAttribute('aria-pressed', String(c === e.currentTarget)); drawRows(); } },
  }, f.label, h('span', { class: 'chip-meta' }, f.count))));
  const search = searchBox(ui, drawRows);
  drawChips();
  drawRows();
  return h('div', { class: 'stack stack--sm' }, applications.length > 5 && search, chips, rows);
}

