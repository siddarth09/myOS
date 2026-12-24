/** Career: the pipeline, follow-ups, weekly targets and outreach (CLAUDE.md §7.2). */
import { h, mount } from '../dom.js';
import { barChart, button, dataRow, emptyState, moduleHeader, panel, progressBar, toast } from '../components/index.js';
import { careerStage } from '../../core/progress.js';
import { addDays, endOfWeek, formatDay, formatRange, startOfWeek } from '../../util/dates.js';
import { coldAfter, dueText, followUpDue, inPlay, openApplicationForm, outreachDue, trackedApplications } from '../applications.js';
import { goalProgress } from '../goal-progress.js';
import { pipeline } from './career-board.js';
import { companiesPanel, markOutreachFollowedUp, openOutreachForm, outreachPanel } from './career-outreach.js';
import { conversationsPanel, followedUp, worthPanel } from './career-people.js';
import { funnelPanel } from './career-funnel.js';
import { viewStyle } from '../live.js';

const TABLES = ['applications', 'application_events', 'companies', 'outreach', 'settings', 'offers'];
const CHART_WEEKS = 8;

async function load(repo) {
  const today = repo.today();
  const [state, applications, companies, outreach, progress] = await Promise.all([
    repo.gateState(), trackedApplications(repo, today, { orderBy: 'applied_on', desc: true }),
    repo.list('companies', { orderBy: 'name' }), repo.list('outreach', { orderBy: 'sent_on', desc: true }), goalProgress(repo, 'career'),
  ]);
  const names = new Map(companies.map((c) => [c.id, c.name]));
  return {
    settings: state.settings ?? {}, offer: state.offer, companies, outreach, today, progress, coldDays: coldAfter(state.settings),
    applications: applications.map((a) => ({ ...a, company: names.get(a.company_id) ?? 'No company' })),
    nameOf: (id) => names.get(id),
  };
}

/** Ignores sync bookkeeping, so an echo of our own write does not redraw the page. */
const signature = (data) => JSON.stringify(data, (key, value) => (['updated_at', 'edited_at', 'created_at'].includes(key) ? undefined : value));

/** @param {HTMLElement} root @param {{ repo: object, navigate: Function }} ctx */
export async function render(root, { repo, navigate }) {
  const [data] = await Promise.all([load(repo), viewStyle('career')]);
  const ui = { filter: 'open', query: '', expanded: new Set(), navigate, repo };
  const view = h('div', { class: 'stack stack--lg career' });
  let drawn = signature(data);
  draw(view, data, ui);
  root.append(view);

  let turn = 0;
  const refresh = async () => {
    const mine = ++turn;
    const next = await load(repo);
    const sign = signature(next);
    if (mine !== turn || sign === drawn) return;
    drawn = sign;
    keepingFocus(view, () => draw(view, next, ui));
  };
  const update = () => refresh().catch(() => toast('Career could not refresh. Reload the page.', { kind: 'error' }));
  const off = repo.subscribe(TABLES, update);
  // A new day makes follow-ups due and applications cold while the page sits open.
  const onVisible = () => { if (document.visibilityState === 'visible') update(); };
  document.addEventListener('visibilitychange', onVisible);
  return () => { turn = -1; off(); document.removeEventListener('visibilitychange', onVisible); ui.cleanup?.(); };
}

/** Redraw without losing the control in use or its half-typed search. */
function keepingFocus(view, redraw) {
  const active = view.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.closest('[data-focus]')?.dataset.focus;
  const caret = active?.selectionStart;
  redraw();
  if (!key) return;
  const again = view.querySelector(`[data-focus="${CSS.escape(key)}"]`);
  // The row may be gone, as after a follow-up on a cold one.
  (again ?? view.querySelector('h1')).focus({ preventScroll: true });
  if (caret !== undefined && caret !== null) again?.setSelectionRange?.(caret, caret);
}

function draw(view, data, ui) {
  ui.cleanup?.();
  const { repo, navigate } = ui;
  const { applications, outreach, offer, today } = data;
  const open = applications.filter((a) => inPlay(a) && !a.cold);
  const cold = applications.filter((a) => a.cold).length;
  const dueRows = [
    ...applications.filter((a) => followUpDue(a, today) && !a.conversation).map((a) => ({ on: a.next_follow_up_on, row: applicationDue(a, data, repo) })),
    ...outreach.filter((o) => outreachDue(o, today)).map((o) => ({ on: o.follow_up_on, row: outreachDueRow(o, data, repo) })),
  ].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));

  const best = [...applications].sort((a, b) => rank(b) - rank(a))[0];
  mount(view,
    moduleHeader({
      title: 'Career',
      subtitle: offer
        ? `Offer confirmed: ${[offer.role, offer.company].filter(Boolean).join(' at ')}.`
        : `${open.length || 'No'} ${open.length === 1 ? 'application' : 'applications'} in play${cold ? `, ${cold} gone cold` : ''}. Target: a humanoid robotics role.`,
      ring: { value: data.progress, sub: data.progress === 100 ? 'Hired' : careerStage({ applications, gateOffer: offer }).label },
      actions: [
        { label: 'Add application', icon: 'plus', onClick: () => openApplicationForm(repo) },
        offer
          ? { label: 'View offer', icon: 'offer', kind: 'ghost', onClick: () => navigate('offer') }
          : { label: 'I got the offer', icon: 'offer', kind: 'violet', onClick: () => navigate('offer', ['offer', 'interview'].includes(best?.status) ? { application: best.id } : {}) },
      ],
    }),
    !offer && conversationsPanel(data, repo),
    !offer && worthPanel(data, repo),
    dueRows.length > 0 && panel({ title: `Follow-ups due (${dueRows.length})`, class: 'career-due' }, h('div', { class: 'rows' }, dueRows.map((d) => d.row))),
    funnelPanel(data),
    pipeline(data, ui),
    h('div', { class: 'grid-12' }, h('div', { class: 'col-5' }, weekPanel(data, navigate)), h('div', { class: 'col-7' }, outreachPanel(data, repo))),
    companiesPanel(data, repo));
}

const rank = (a) => ['rejected', 'withdrawn', 'applied', 'screen', 'interview', 'offer'].indexOf(a.status);

const save = async (promise, done) => {
  try {
    await promise;
    toast(done, { kind: 'ok' });
  } catch (err) {
    toast(err.message || 'That did not save. Try again.', { kind: 'error' });
  }
};

const nudgeButton = (label, onClick, focus) => {
  const el = button({ label, small: true, onClick });
  el.dataset.focus = focus;
  return el;
};

function applicationDue(a, { today }, repo) {
  return dataRow({
    title: a.company, meta: `${a.role ?? 'Application'} · ${dueText(a.next_follow_up_on, today)}`, due: true,
    value: nudgeButton('Followed up', () => followedUp(repo, a), `nudge-${a.id}`),
    onEdit: () => openApplicationForm(repo, a),
  });
}

function outreachDueRow(o, { today, companies, nameOf }, repo) {
  return dataRow({
    title: o.person, meta: ['Outreach', nameOf(o.company_id), dueText(o.follow_up_on, today)].filter(Boolean).join(' · '), due: true,
    value: nudgeButton('Followed up', () => save(markOutreachFollowedUp(repo, o), 'Logged. Next follow-up in a week.'), `nudge-${o.id}`),
    onEdit: () => openOutreachForm(repo, companies, o),
  });
}

function weekPanel({ applications, outreach, settings, today }, navigate) {
  const monday = startOfWeek(today);
  const inWeek = (from) => (iso) => iso && iso >= from && iso <= endOfWeek(from);
  const sent = (from) => ({
    applications: applications.filter((a) => inWeek(from)(a.applied_on)).length,
    outreach: outreach.filter((o) => inWeek(from)(o.sent_on)).length,
  });
  const now = sent(monday);
  const meter = (label, value, target) => (target > 0
    ? progressBar({ label, value, max: target, showLabel: true, color: value >= target ? 'ok' : 'cyan', valueText: `${value} of ${target}${value >= target ? ', done' : ''}` })
    : h('p', { class: 'split' }, h('span', null, label), h('span', { class: 'num' }, `${value}, no target`)));
  const weeks = Array.from({ length: CHART_WEEKS }, (_, i) => addDays(monday, 7 * (i - CHART_WEEKS + 1)));
  const totals = weeks.map(sent);
  const any = totals.some((t) => t.applications || t.outreach);
  return panel({ title: 'This week', actions: [{ label: 'Edit targets', onClick: () => navigate('settings') }] },
    h('p', { class: 'muted small' }, formatRange(monday, endOfWeek(monday))),
    meter('Applications', now.applications, settings.weekly_app_target ?? 0),
    meter('Outreach', now.outreach, settings.weekly_outreach_target ?? 0),
    any ? barChart({
      label: 'Applications and outreach sent per week', height: 170,
      labels: weeks.map((w) => formatDay(w, { month: 'short', day: 'numeric' })),
      series: [
        { name: 'Applications', values: totals.map((t) => t.applications), color: 'cyan' },
        { name: 'Outreach', values: totals.map((t) => t.outreach), color: 'muted' },
      ],
    }) : emptyState({ body: `Nothing sent in the last ${CHART_WEEKS} weeks. The weekly chart starts with your next application or message.` }));
}
