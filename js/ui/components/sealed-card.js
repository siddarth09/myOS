/** Sealed goals: the card, the full sealed view, and the unlock sequence (CLAUDE.md §5.2, §5.3 step 7). */
import { h, svg, reducedMotion } from '../dom.js';
import { formatDay } from '../../util/dates.js';
import { toast } from './toast.js';
import { icon } from './icon.js';
import { GOAL_ROUTES } from '../routes.js';

/** Total length of the unlock sequence, and one card's share of it. */
const TOTAL_MS = 1200;
const CARD_MS = 520;
const SPLIT_MS = 220;

const PREVIEWS = {
  bike: ['Research and shortlist starts here', 'Savings begin with your first paycheck', 'The purchase step opens'],
  half_marathon: ['16-week plan, starts automatically', 'Run log with pace and weekly mileage', 'Every session dated back from race day'],
  ebc: ['Training plan by week, counted back from the trek', 'Gear, permit and altitude checklists', 'Trek budget against savings'],
  fitness_mind: ['Gym log with personal records', 'Meditation, trainer sessions, journal and sleep', 'A streak for each practice'],
  life_admin: ['Budgets by category', 'Protein and water against your targets', 'Gated habits join your day'],
};

/** Lock drawn in two halves so it can split open. */
function lockGlyph(size) {
  const half = (cls, body, shackle) => svg('g', { class: cls },
    svg('path', { d: body, fill: 'currentColor' }),
    svg('path', { d: shackle, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4 }));
  return svg('svg', { class: 'lock-glyph', viewBox: '0 0 32 32', width: size, height: size, 'aria-hidden': 'true' },
    half('lock-left', 'M6 14h9.5v13H8a2 2 0 0 1-2-2z', 'M10 14v-3.5a6 6 0 0 1 5.5-6'),
    half('lock-right', 'M16.5 14H26v11a2 2 0 0 1-2 2h-7.5z', 'M22 14v-3.5a6 6 0 0 0-5.5-6'));
}

/**
 * @param {object} o
 * @param {{key:string,title:string}} o.goal
 * @param {string|string[]} [o.preview] what will start
 * @param {() => void} [o.onDrop] adds the "Drop offer letter" button
 * @param {boolean} [o.compact] one link to the sealed module, no button
 */
export function sealedCard({ goal, preview, onDrop, compact = false }) {
  const text = h('span', { class: 'sealed-text' },
    h('span', { class: 'sealed-title' }, goal.title),
    h('span', { class: 'sealed-line' }, 'Unlocks with your offer.'));
  const attrs = { class: ['sealed-card', compact && 'sealed-card--compact'], dataset: { goalKey: goal.key } };
  if (compact) return h('a', { ...attrs, href: `#${GOAL_ROUTES[goal.key] ?? 'offer'}` }, lockGlyph(26), text);
  const lines = [preview ?? []].flat();
  return h('article', attrs, lockGlyph(30), text,
    lines.length > 0 && h('p', { class: 'sealed-preview' }, lines.join('. ')),
    onDrop && h('button', { type: 'button', class: 'btn btn--ghost', on: { click: onDrop } }, 'Drop offer letter'));
}

/**
 * Full-page sealed state for a gated module. The shell re-renders it when the gate opens elsewhere.
 * @param {HTMLElement} root
 * @param {string} goalKey
 * @param {{goal?: object, preview?: string|string[], navigate: Function}} o
 */
export function renderSealed(root, goalKey, { goal, preview, navigate }) {
  const lines = [preview ?? PREVIEWS[goalKey] ?? []].flat();
  root.append(h('section', { class: 'sealed-view', dataset: { goalKey } },
    h('div', { class: 'sealed-view-lock' }, lockGlyph(64)),
    h('div', { class: 'stack' },
      h('h1', { tabindex: '-1' }, goal?.title ?? 'Sealed goal'),
      h('p', { class: 'sealed-view-line' }, 'Unlocks with your offer.'),
      goal?.target_date && h('p', { class: 'muted' }, `Target date: ${formatDay(goal.target_date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}`),
      lines.length > 0 && h('div', { class: 'stack stack--sm' },
        h('h2', null, 'What starts when it opens'),
        h('ul', { class: 'sealed-view-list' }, lines.map((line) => h('li', null, line)))),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn--violet', on: { click: () => navigate('offer') } }, icon('offer'), 'Drop offer letter'),
        h('button', { type: 'button', class: 'btn btn--ghost', on: { click: () => navigate('career') } }, 'Go to career')))));
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Break the seals one by one: the lock splits, the panel brightens, then the revealed element takes its place
 * and its ring draws in. About 1.2 s for any number of cards.
 * With reduced motion the swap is instant and one toast says what happened.
 * @param {Array<Element|{card: Element, reveal?: Element|(() => Element)}>} cards
 * @param {{message?: string}} [options] replaces the reduced-motion toast text
 * @returns {Promise<{animated: boolean}>}
 */
export async function unlockSequence(cards, { message } = {}) {
  const steps = [...cards].map((c) => (c instanceof Element ? { card: c } : c)).filter((s) => s.card);
  if (!steps.length) return { animated: false };
  const swap = ({ card, reveal }) => {
    const next = typeof reveal === 'function' ? reveal() : reveal;
    if (next) {
      const hadFocus = card.contains(document.activeElement);
      card.replaceWith(next);
      if (hadFocus) next.focus?.();
    } else card.classList.add('is-unlocked');
    return next ?? card;
  };

  if (reducedMotion()) {
    steps.forEach(swap);
    toast(message ?? `Offer confirmed. ${steps.length} ${steps.length === 1 ? 'goal' : 'goals'} unlocked.`, { kind: 'ok' });
    return { animated: false };
  }
  const gap = steps.length > 1 ? (TOTAL_MS - CARD_MS) / (steps.length - 1) : 0;
  await Promise.all(steps.map(async (step, i) => {
    await wait(i * gap);
    step.card.classList.add('is-unlocking');
    await wait(SPLIT_MS);
    const shown = swap(step);
    shown.classList.add('is-revealed');
    await wait(CARD_MS - SPLIT_MS);
    shown.classList.remove('is-revealed');
  }));
  return { animated: true };
}
