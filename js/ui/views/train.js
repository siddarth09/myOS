/** Phone hub for the Train tab: half marathon, Everest and fitness, with what is planned today. */
import { h, mount } from '../dom.js';
import { icon } from '../components/icon.js';
import { moduleHeader } from '../components/panel.js';
import { isUnlocked } from '../../core/gate.js';
import { formatDay, diffDays } from '../../util/dates.js';
import { formatDistance } from '../../util/format.js';
import { ROUTES } from '../routes.js';

const KIND = {
  easy: 'Easy run', long: 'Long run', tempo: 'Tempo run', intervals: 'Intervals', rest: 'Rest day', cross: 'Cross-training', race: 'Race day',
  stairs: 'Stair climb', weighted_hike: 'Weighted hike', cardio_base: 'Cardio', strength: 'Strength', back_to_back: 'Back-to-back hike',
};

export async function render(root, { repo }) {
  async function draw() {
    const today = repo.today();
    const [state, runs, treks, settings, race, trek, workouts] = await Promise.all([
      repo.gateState(), repo.list('run_plan_sessions', { from: today, to: today }), repo.list('trek_plan_sessions', { from: today, to: today }),
      repo.settings(), repo.first('races', {}), repo.first('treks', {}), repo.list('workouts', { from: today, to: today }),
    ]);
    const daysTo = (iso, what) => {
      const days = iso ? diffDays(today, iso) : -1;
      return days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} to ${what}` : iso ? formatDay(iso) : null;
    };
    const run = runs[0];
    const session = treks[0];
    const cards = [
      ['half', run && `Today: ${KIND[run.kind] ?? run.kind}${run.target_km ? `, ${formatDistance(run.target_km, settings?.units)}` : ''}`, daysTo(race?.race_date, 'race day')],
      ['ebc', session && `Today: ${KIND[session.kind] ?? session.kind}`, daysTo(trek?.planned_start ?? trek?.window_start, 'the trek')],
      ['fitness', workouts.length ? 'Workout logged today' : 'No workout logged today', null],
    ];
    mount(root, moduleHeader({ title: 'Train' }), h('div', { class: 'hub-list' }, cards.map(([route, now, later]) => {
      const sealed = !isUnlocked(ROUTES[route].goal, state);
      return h('a', { class: 'hub-link', href: `#${route}` }, icon(sealed ? 'lock' : ROUTES[route].icon, 26),
        h('span', { class: 'row-main' }, h('span', { class: 'hub-title' }, ROUTES[route].title),
          h('span', { class: 'row-meta' }, sealed ? 'Unlocks with your offer.' : [now, later].filter(Boolean).join('. ') || 'No session planned today')),
        icon('right', 20));
    })));
  }
  await draw();
  return repo.subscribe(['goals', 'offers', 'settings', 'run_plan_sessions', 'trek_plan_sessions', 'races', 'treks', 'workouts'], () => { draw().catch(console.error); });
}
