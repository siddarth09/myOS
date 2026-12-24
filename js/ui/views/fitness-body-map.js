/** The holographic body: what each muscle got this week or month, drawn more solid the more it was trained. */
import { h, mount } from '../dom.js';
import { button, panel, segmented } from '../components/index.js';
import { hologram } from '../hologram/hologram.js';
import { FULL_SETS_PER_WEEK, MUSCLES, distribution, muscleLoad, trainingPeriod } from '../../core/muscles.js';
import { formatNumber, plural } from '../../util/format.js';
import { formatDay, formatRange } from '../../util/dates.js';
import { dayInText } from './habits-kit.js';

const BEHIND = ['traps', 'rear_delts', 'triceps', 'lats', 'upper_back', 'lower_back', 'glutes', 'hamstrings', 'calves'];
const BESIDE = ['side_delts', 'abductors', 'obliques'];
const facing = (key) => (BEHIND.includes(key) ? 158 : BESIDE.includes(key) ? 318 : 336);
const SHOWN = 6;
const setsOf = (n) => `${formatNumber(n, 1)} ${n === 1 ? 'set' : 'sets'}`;

/** @param {{ kind: string, back: number }} view @param {{ from: string, to: string }} period */
function periodName({ kind, back }, period) {
  if (kind === 'month') return back ? formatDay(period.from, { month: 'long', year: 'numeric' }) : 'This month';
  return back === 0 ? 'This week' : back === 1 ? 'Last week' : formatRange(period.from, period.to);
}

/**
 * @param {{ workouts: object[], sets: object[], today: string, ui: object, onLog: () => void }} o ui: kept between redraws of the page
 * @returns {HTMLElement}
 */
export function bodyMapPanel({ workouts, sets, today, ui, onLog }) {
  const view = ui.map ??= { kind: 'week', back: 0, picked: null, all: false };
  const figure = view.figure ??= hologram({ label: 'Body map', onPick: (n) => view.pick(MUSCLES[n - 1]?.key ?? null) });
  const readout = h('div', { class: 'map-readout stack' });
  const when = h('strong', { class: 'map-when', 'aria-live': 'polite' });
  const step = (by, label, glyph) => {
    const b = h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': label, on: { click: () => { view.back += by; draw(); } } }, h('span', { 'aria-hidden': 'true' }, glyph));
    return b;
  };
  const older = step(1, 'Earlier', '‹');
  const newer = step(-1, 'Later', '›');
  const first = workouts.reduce((min, w) => (w.date < min ? w.date : min), today);

  const stage = h('div', { class: 'map-stage' }, figure.el,
    h('div', { class: 'map-turn cluster' }, [['Front', 336], ['Side', 270], ['Back', 180]].map(([label, deg]) => button({ label, small: true, kind: 'ghost', onClick: () => figure.turnTo(deg) }))));
  figure.ready.then((ok) => { if (!ok) { stage.classList.add('map-stage--none'); mount(stage, h('p', { class: 'muted small' }, 'This browser could not draw the 3D figure. The list has the same numbers.')); } });

  view.pick = (key) => {
    view.picked = view.picked === key ? null : key;
    draw();
  };

  function draw() {
    const period = trainingPeriod(view.kind, today, view.back);
    const load = muscleLoad(workouts, sets, period);
    const name = periodName(view, period);
    const levels = [];
    for (const m of load.muscles) levels[m.index] = m.level;
    const key = levels.join();
    if (view.levels !== key) { view.levels = key; figure.setLevels(levels); }
    const picked = load.muscles.find((m) => m.key === view.picked);
    figure.select(picked?.index ?? 0);
    const trained = load.muscles.filter((m) => m.sets > 0).sort((a, b) => b.sets - a.sets);
    figure.el.querySelector('canvas').setAttribute('aria-label', trained.length
      ? `Body map, ${name.toLowerCase()}. Most trained: ${trained.slice(0, 3).map((m) => `${m.label} ${setsOf(m.sets)}`).join(', ')}. Arrow keys turn it.`
      : `Body map, ${name.toLowerCase()}. No sets logged.`);
    when.textContent = name;
    newer.disabled = view.back === 0;
    older.disabled = period.from <= first;
    const focus = document.activeElement?.dataset?.focus;
    mount(readout, load.sets ? filled(load, trained, picked, period, distribution(muscleLoad(workouts, sets, trainingPeriod(view.kind, today, view.back + 1)))) : empty(name));
    if (focus?.startsWith('muscle-')) readout.querySelector(`[data-focus="${focus}"]`)?.focus({ preventScroll: true });
  }

  function empty(name) {
    const now = view.back === 0;
    return h('div', { class: 'empty' }, h('h3', null, now ? `Nothing lifted yet ${name.toLowerCase()}` : `No sets in ${name.replace(/^L/, 'l')}`),
      h('p', null, 'Muscles light up as sets come in from Hevy or from a workout you log here.'),
      h('div', { class: 'btn-row' }, now && button({ label: 'Log workout', onClick: onLog }), !older.disabled && button({ label: 'Go back one', kind: 'ghost', onClick: () => { view.back += 1; draw(); } })));
  }

  function filled(load, trained, picked, period, before) {
    const most = trained[0]?.sets ?? 1;
    const rows = view.all || trained.findIndex((m) => m === picked) >= SHOWN ? trained : trained.slice(0, SHOWN);
    const rested = load.muscles.filter((m) => m.sets === 0);
    const target = FULL_SETS_PER_WEEK * period.weeks;
    return [
      h('p', { class: 'map-total' }, h('span', { class: 'map-number' }, load.sets), ` ${load.sets === 1 ? 'set' : 'sets'} in ${plural(load.sessions, 'session')}`),
      spread(distribution(load), before),
      picked ? detail(picked, target) : h('p', { class: 'muted small' }, 'Drag the body to turn it. Tap a muscle to see what trained it.'),
      h('h3', null, 'By muscle'),
      h('ul', { class: 'muscle-list' }, rows.map((m) => h('li', null, h('button', {
        type: 'button', class: 'muscle', 'aria-pressed': String(m === picked), dataset: { focus: `muscle-${m.key}` },
        on: { click: () => { view.pick(m.key); if (view.picked) figure.turnTo(facing(m.key)); } },
      }, h('span', { class: 'muscle-name' }, m.label),
      h('span', { class: 'muscle-track', 'aria-hidden': 'true' }, h('span', { class: 'muscle-fill', style: { width: `${(100 * m.sets) / most}%`, opacity: 0.25 + 0.75 * m.level } })),
      h('span', { class: 'muscle-sets num' }, formatNumber(m.sets, 1), h('span', { class: 'sr-only' }, ' sets')))))),
      trained.length > rows.length && h('div', null, button({ label: `Show all ${trained.length}`, small: true, kind: 'ghost', onClick: () => { view.all = true; draw(); } })),
      rested.length > 0 && h('div', { class: 'map-rested' }, h('h3', null, 'Not trained'),
        h('p', { class: 'muted' }, rested.map((m) => m.label).join(', '))),
      load.unknown.length > 0 && h('p', { class: 'muted small' }, `Not placed on the body: ${load.unknown.join(', ')}.`),
      h('p', { class: 'map-key muted small' }, h('span', { class: 'map-scale', 'aria-hidden': 'true' }), `Solid at ${formatNumber(target)} sets ${view.kind === 'month' ? 'a month' : 'a week'}. A helping muscle counts as half a set. Walks and runs have no sets, so they are not shown here.`),
    ];
  }

  /** The share of the work each region got, with a mark where it was the period before. */
  function spread(now, before) {
    if (!now) return null;
    const last = view.kind === 'month' ? 'the month before' : 'the week before';
    const top = Math.max(...now.map((r) => r.share), ...(before ?? []).map((r) => r.share));
    return h('div', { class: 'stack stack--sm' }, h('h3', null, 'Distribution'),
      h('ul', { class: 'spread' }, now.map((r, i) => {
        const was = before?.[i].share;
        return h('li', null, h('span', null, r.label),
          h('span', { class: 'spread-track', 'aria-hidden': 'true' }, h('span', { class: 'spread-fill', style: { width: `${(100 * r.share) / top}%` } }), before && h('span', { class: 'spread-was', style: { left: `${(100 * was) / top}%` } })),
          h('span', { class: 'num spread-share' }, `${r.share}%`, before && h('span', { class: 'sr-only' }, `, ${was}% ${last}`)));
      })),
      before && h('p', { class: 'muted small' }, h('span', { class: 'spread-was spread-was--key', 'aria-hidden': 'true' }), `marks ${last}`));
  }

  function detail(m, target) {
    return h('div', { class: 'muscle-detail' }, h('div', { class: 'cluster' }, h('h3', null, m.label), h('span', { class: 'muted small' }, m.sets ? `${setsOf(m.sets)}, ${Math.round((100 * m.sets) / target)}% of a full ${view.kind}` : 'No sets')),
      m.exercises.length > 0 && h('p', null, m.exercises.slice(0, 5).map((e) => `${e.name} (${formatNumber(e.sets, 1)})`).join(', '), m.exercises.length > 5 && `, and ${m.exercises.length - 5} more`),
      h('p', { class: 'muted small' }, m.last ? `Last trained directly: ${dayInText(m.last, today)}.` : 'Never trained directly.'));
  }

  draw();
  return panel({ class: 'map-panel' },
    h('div', { class: 'map-bar' }, h('h2', null, 'Muscles trained'),
      h('div', { class: 'cluster' }, segmented({ label: 'Period', value: view.kind, options: [{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }], onChange: (kind) => { Object.assign(view, { kind, back: 0 }); draw(); } }),
        h('div', { class: 'map-step' }, older, when, newer))),
    h('div', { class: 'map-body' }, stage, readout));
}

export const disposeBodyMap = (ui) => { ui.map?.figure?.dispose(); ui.map = undefined; };
