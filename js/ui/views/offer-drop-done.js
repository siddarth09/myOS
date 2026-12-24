/** After confirming: the unlock sequence and next steps, and the page for an offer that is already confirmed. */
import { h, mount } from '../dom.js';
import { button, dataRow, formModal, icon, panel, ring, sealedCard, toast, unlockSequence } from '../components/index.js';
import { GOAL_ROUTES, goalColor } from '../routes.js';
import { writeSeals } from '../seen-seals.js';
import { goalProgress } from '../goal-progress.js';
import { createTrainingPlans, planSummary } from '../training-plans.js';
import { isUnlocked } from '../../core/gate.js';
import { addDays, formatDay, nextPayday } from '../../util/dates.js';
import { formatMoney, plural } from '../../util/format.js';
import { offerColumns, offerFields } from './offer-drop-form.js';
import { ACCEPT, checkFile } from './offer-drop-read.js';

const LONG_DAY = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
const day = (iso) => formatDay(iso, LONG_DAY);

/** Create missing plans. A failure is reported, never thrown: the offer itself is already confirmed. */
export async function createPlans(repo, startDate, options = {}) {
  try {
    return { ...await createTrainingPlans(repo, { startDate, ...options }), error: null };
  } catch (err) {
    console.error('Training plans were not created', err);
    return { half: null, ebc: null, error: err.message || 'Something went wrong.' };
  }
}

const offerTitle = (offer) => [offer.role, offer.company].filter(Boolean).join(' at ');

async function goalTile(repo, goal) {
  const value = await goalProgress(repo, goal.key).catch(() => 0);
  return () => h('a', { class: 'tile offer-goal', href: `#${GOAL_ROUTES[goal.key]}` },
    ring({ value, size: 84, stroke: 7, color: goalColor(goal.key), label: `${goal.title} progress`, animate: true }),
    h('span', { class: 'offer-goal-text' }, h('span', { class: 'offer-goal-title' }, goal.title), h('span', { class: 'text-ok small' }, 'Open')));
}

/** @param {{ offer: object, opened: object[], planned: object, hadPlans: boolean, othersInPlay: number, name?: string }} result */
export async function renderUnlocked(ctx, { offer, opened, planned, hadPlans, othersInPlay, name }) {
  const { view, repo } = ctx;
  const reveals = await Promise.all(opened.map((goal) => goalTile(repo, goal)));
  if (ctx.left) return;
  const cards = opened.map((goal) => sealedCard({ goal }));
  const steps = h('div', { class: 'offer-steps' });
  mount(view,
    h('header', null, h('h1', { tabindex: '-1' }, 'Offer confirmed'), h('p', { class: 'offer-lead' }, `${offerTitle(offer)}. Congratulations${name ? `, ${name}` : ''}.`)),
    cards.length > 0 && h('div', { class: 'offer-stage' }, cards), steps);
  window.scrollTo(0, 0);
  view.querySelector('h1').focus({ preventScroll: true });
  if (cards.length) {
    await unlockSequence(cards.map((card, i) => ({ card, reveal: reveals[i] })), {
      message: `Offer confirmed. ${plural(opened.length, 'goal')} unlocked.`,
    });
  }
  if (ctx.left) return;
  const state = await repo.gateState();
  writeSeals(state, state.goals.filter((g) => !isUnlocked(g.key, state)).map((g) => g.key)); // Today need not play it again
  mount(steps, planBanner(ctx, planned, hadPlans), nextSteps(ctx, offer, { planned, hadPlans, othersInPlay }));
}

function planBanner(ctx, planned, hadPlans) {
  const { repo } = ctx;
  if (!planned.error && !hadPlans) return null;
  const banner = h('div', { class: 'banner banner--warn', role: 'status' });
  const say = (text, ...actions) => mount(banner, h('span', null, text), actions.length > 0 && h('div', { class: 'btn-row' }, actions));
  const tomorrow = addDays(repo.today(), 1);
  const run = async (options) => {
    const result = await createPlans(repo, tomorrow, options);
    if (result.error) say(`The plans were not created: ${result.error}`, button({ label: 'Try again', small: true, onClick: () => run(options) }));
    else say(`Training plans are ready: ${planText(result)}.`);
  };
  if (planned.error) say(`Your goals are open, but the training plans were not created: ${planned.error}`, button({ label: 'Try again', small: true, onClick: () => run({}) }));
  else {
    say('You already have a training plan. Rebuild the sessions after today? Logged runs and finished sessions stay.',
      button({ label: 'Rebuild from tomorrow', small: true, onClick: () => run({ replaceFuture: true }) }),
      button({ label: 'Keep my plan', small: true, onClick: () => { banner.remove(); } }));
  }
  return banner;
}

const planText = ({ half, ebc }) => [half?.created && `${plural(half.created, 'half marathon session')}`, ebc?.created && `${plural(ebc.created, 'Everest session')}`].filter(Boolean).join(' and ') || 'nothing needed changing';

function nextSteps({ navigate }, offer, { planned, hadPlans, othersInPlay }) {
  const payday = offer.start_date && nextPayday(offer.start_date);
  const created = (planned.half?.created ?? 0) + (planned.ebc?.created ?? 0);
  const step = (iconName, title, meta, label, route) => dataRow({ lead: icon(iconName), title, meta, value: button({ label, small: true, onClick: () => { navigate(route); } }) });
  return panel({ title: 'Next steps' }, h('div', { class: 'rows' },
    created > 0 && step('half', 'See your training plan', `${planText(planned)}, starting tomorrow.`, 'Open plan', 'half'),
    !created && hadPlans && step('half', 'Check your training plan', 'Your existing sessions were kept.', 'Open plan', 'half'),
    step('wallet', 'Set savings targets', payday ? `Funding starts on ${day(payday)}, your first payday.` : 'Funding starts once the offer has a start date.', 'Set targets', 'money'),
    step('bike', 'Pick your first bike', 'Shortlist now. The purchase step is open.', 'Open bike', 'bike'),
    othersInPlay > 0 && step('career', 'Close your other applications', `${plural(othersInPlay, 'application')} still in play. Withdraw them so their follow-ups stop.`, 'Open career', 'career')));
}

const PERIOD = { year: 'per year', month: 'per month', hour: 'per hour' };

/** The page when an offer is already confirmed. */
export async function renderConfirmed(ctx, offer) {
  const { view, repo, navigate } = ctx;
  const [plans, url] = await Promise.all([planSummary(repo), repo.offerFileUrl(offer.letter_path).catch(() => null)]);
  if (ctx.left) return;
  if (url) ctx.urls.push(url);
  const missing = !plans.halfExists || !plans.ebcExists;
  const fact = (label, value) => h('div', { class: 'offer-fact' }, h('dt', null, label), h('dd', null, value));
  const plansBanner = missing && h('div', { class: 'banner banner--warn' }, h('span', null, 'Some training plans have not been created yet.'),
    button({
      label: 'Create plans', small: true, busyLabel: 'Creating…',
      onClick: async () => {
        const result = await createPlans(repo, addDays(repo.today(), 1));
        if (result.error) { toast(`The plans were not created: ${result.error}`, { kind: 'error' }); return; }
        plansBanner.remove();
        toast(`Training plans are ready: ${planText(result)}.`, { kind: 'ok' });
      },
    }));
  mount(view,
    h('header', null, h('h1', { tabindex: '-1' }, 'Offer confirmed'), h('p', { class: 'muted offer-lead' }, 'Your goals are open.')),
    plansBanner,
    panel({ title: offerTitle(offer) || 'Your offer', actions: [{ label: 'Edit details', icon: 'edit', onClick: () => editOffer(repo, offer) }] },
      h('dl', { class: 'offer-facts' },
        fact('Start date', offer.start_date ? day(offer.start_date) : 'Not set'),
        fact('Base salary', offer.salary_amount === null || offer.salary_amount === undefined ? 'Not set' : `${formatMoney(offer.salary_amount, offer.currency)} ${PERIOD[offer.salary_period] ?? ''}`),
        fact('First payday', offer.start_date ? day(nextPayday(offer.start_date)) : 'Needs a start date'),
        fact('Letter', offer.letter_path ? (url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open letter') : 'Stored. Connect to open it.') : attachButton(repo, offer))),
      offer.notes && h('p', { class: 'offer-notes' }, offer.notes)),
    h('div', { class: 'split offer-by-hand' }, h('p', { class: 'muted' }, 'If the offer is withdrawn, settings can seal your goals again. Your logs stay.'),
      button({ label: 'Offer settings', onClick: () => { navigate('settings'); } })));
}

function attachButton(repo, offer) {
  const input = h('input', {
    type: 'file', accept: ACCEPT, class: 'sr-only', tabindex: '-1', 'aria-label': 'Offer letter file',
    on: {
      change: async () => {
        const [file] = input.files;
        if (!file) return;
        try {
          await checkFile(file);
          const { path } = await repo.saveOfferFile(offer.id, file);
          await repo.save('offers', { id: offer.id, letter_path: path });
          toast('Letter attached.', { kind: 'ok' });
        } catch (err) {
          toast(err.message, { kind: 'error' });
        }
        input.value = '';
      },
    },
  });
  return h('span', null, button({ label: 'Attach letter', small: true, icon: 'upload', onClick: () => { input.click(); } }), input);
}

function editOffer(repo, offer) {
  formModal({
    title: 'Edit offer details', submitLabel: 'Save details', fields: offerFields(offer), values: { ...offer, salary_period: offer.salary_period ?? 'year' },
    onSubmit: async (data) => {
      await repo.save('offers', { id: offer.id, ...offerColumns(data) });
      const [was, now] = [offer.start_date, data.start_date].map((iso) => (iso ? nextPayday(iso) : null));
      if (was === now) { toast('Offer details saved.', { kind: 'ok' }); return; }
      // Move savings that still follow the old payday; a date set by hand stays.
      const goals = (await repo.list('savings_goals')).filter((g) => ['bike', 'ebc'].includes(g.key) && (g.start_funding_on ?? null) === was);
      if (goals.length) await repo.saveMany('savings_goals', goals.map((g) => ({ id: g.id, start_funding_on: now })));
      toast(goals.length && now ? `Saved. Savings now start on ${day(now)}.` : 'Offer details saved.', { kind: 'ok' });
    },
  });
}
