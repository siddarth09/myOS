/**
 * The dashboard's signature instrument: six concentric tick gauges around the daily score,
 * with a readout per goal. A sealed goal has a dormant track and a sealed card for a readout.
 */
import { h, svg, nextId, mount } from '../dom.js';
import { tickBand, arcPath, ringColor } from './ring.js';
import { sealedCard, unlockSequence } from './sealed-card.js';
import { GOAL_ROUTES, GOAL_SHORT, goalColor } from '../routes.js';

const SIZE = 440;
const C = SIZE / 2;
const OUTER = 206;
const PITCH = 25;
const BAND = 13;

function track(goal, i) {
  const r = OUTER - i * PITCH;
  const name = GOAL_SHORT[goal.key] ?? goal.title;
  const label = svg('text', { class: 'cluster-label', x: C - 10, y: C - r, 'text-anchor': 'end', 'dominant-baseline': 'central' }, name);
  if (goal.sealed) {
    return svg('g', { class: 'cluster-track is-sealed', dataset: { goalKey: goal.key } },
      svg('path', { d: arcPath(C, C, r, 0, 270), fill: 'none', stroke: 'var(--sealed)', 'stroke-width': 3, 'stroke-dasharray': '2 10' }),
      label);
  }
  return svg('g', { class: 'cluster-track', dataset: { goalKey: goal.key } },
    tickBand({ cx: C, cy: C, r, from: 0, sweep: 270, value: goal.value, stroke: BAND, color: ringColor(goal.color ?? goalColor(goal.key)), pitch: 6, tick: 2 }),
    label);
}

function readout(goal, note) {
  if (goal.sealed) return sealedCard({ goal, compact: true });
  return h('a', { class: 'readout', href: `#${GOAL_ROUTES[goal.key] ?? 'dashboard'}`, dataset: { goalKey: goal.key } },
    h('span', { class: 'readout-title' }, h('span', { class: `readout-key readout-key--${goal.color ?? goalColor(goal.key)}`, 'aria-hidden': 'true' }), goal.title),
    h('span', { class: 'readout-value' }, String(Math.round(goal.value ?? 0)), h('span', { class: 'ring-unit' }, '%')),
    note && h('span', { class: 'readout-note' }, note));
}

/**
 * @param {object} o
 * @param {Array<{key:string,title:string,value?:number,sealed:boolean,note?:string,color?:string}>} o.goals outermost first
 * @param {number|null} o.score daily score, 0 to 100
 * @param {string} [o.scoreLabel] text under the score
 * @param {() => void} [o.onScore] tapping the score, e.g. to open the breakdown
 * @param {boolean} [o.animate] draw all gauges in from 0
 * @returns {HTMLElement & {update: Function, unlock: Function}}
 *   update(o) redraws without animation; unlock(o) runs the unlock sequence from the current sealed state to the new one
 */
export function ringCluster({ goals, score, scoreLabel = 'Today', onScore, animate = false }) {
  const titleId = nextId('cluster');
  const dial = h('div', { class: 'cluster-dial' });
  const list = h('div', { class: 'cluster-readouts' });
  const el = h('section', { class: 'goal-cluster', 'aria-labelledby': titleId },
    h('h2', { class: 'sr-only', id: titleId }, 'Goals'), dial, list);

  const center = (value, text) => {
    const known = value !== null && value !== undefined;
    const body = [
      h('span', { class: 'cluster-score' }, known ? String(Math.round(value)) : '–'),
      h('span', { class: 'cluster-score-label' }, text),
    ];
    const name = known ? `Daily score ${Math.round(value)} out of 100` : 'No daily score yet';
    return onScore
      ? h('button', { type: 'button', class: 'cluster-center', 'aria-label': `${name}. Show breakdown`, on: { click: onScore } }, body)
      : h('div', { class: 'cluster-center', role: 'img', 'aria-label': name }, body);
  };

  const art = (items) => svg('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, 'aria-hidden': 'true' }, items.map(track));

  const highlight = (key) => {
    dial.classList.toggle('has-focus', Boolean(key));
    for (const g of dial.querySelectorAll('.cluster-track')) g.classList.toggle('is-focus', g.dataset.goalKey === key);
  };
  const keyOf = (e) => e.target.closest?.('[data-goal-key]')?.dataset.goalKey;
  list.addEventListener('pointerover', (e) => highlight(keyOf(e)));
  list.addEventListener('pointerleave', () => highlight(null));
  list.addEventListener('focusin', (e) => highlight(keyOf(e)));
  list.addEventListener('focusout', () => highlight(null));

  function draw(state, { drawIn = false } = {}) {
    el.classList.toggle('ring--animate', drawIn);
    mount(dial, art(state.goals), center(state.score, state.scoreLabel ?? scoreLabel));
    mount(list, state.goals.map((g) => readout(g, g.note)));
  }

  draw({ goals, score, scoreLabel }, { drawIn: animate });

  el.update = (state) => draw(state);
  el.unlock = async (state) => {
    el.classList.remove('ring--animate');
    const opened = state.goals.filter((g) => !g.sealed && list.querySelector(`.sealed-card[data-goal-key="${g.key}"]`));
    const steps = opened.map((g) => ({
      card: list.querySelector(`.sealed-card[data-goal-key="${g.key}"]`),
      reveal: () => {
        const fresh = track(g, state.goals.indexOf(g));
        fresh.classList.add('ring--animate');
        dial.querySelector(`.cluster-track[data-goal-key="${g.key}"]`)?.replaceWith(fresh);
        return readout(g, g.note);
      },
    }));
    const result = await unlockSequence(steps, { message: state.message });
    dial.querySelector('.cluster-center')?.replaceWith(center(state.score, state.scoreLabel ?? scoreLabel));
    return result;
  };
  return el;
}
