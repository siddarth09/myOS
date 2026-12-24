/** Time on feet for Everest: weekly hours, distance and climb, and the long efforts behind them. */
import { h } from '../dom.js';
import { barChart, dataRow, panel, stat } from '../components/index.js';
import { addDays, formatDay } from '../../util/dates.js';
import { formatDistance, formatNumber } from '../../util/format.js';
import { isStairs, longEfforts, weeksOnFeet } from '../../core/training-match.js';
import { SHORT_DATE } from './half-shared.js';
import { effortText, minutesText } from './half-watch.js';
import { withSource } from './health-source.js';

const SHOWN = 6;
const has = (v) => v !== null && v !== undefined;
const nameOf = (w) => (isStairs(w) ? 'Stairs' : w.kind === 'hike' ? 'Hike' : 'Long walk');

/** What a recorded activity covers, in words. */
export const recordedText = (w, units) => [
  minutesText(Math.round(w.duration_min)), w.distance_km > 0 && formatDistance(w.distance_km, units), effortText(w),
].filter(Boolean).join(', ');

/** @param {{ runs: object[], workouts: object[], days: object[], units: string, todayIso: string }} o */
export function feetPanel({ runs, workouts, days, units, todayIso }) {
  const weeks = weeksOnFeet({ runs, workouts, days, todayIso });
  const efforts = longEfforts(workouts, addDays(todayIso, -56));
  if (!weeks.some((w) => w.minutes || w.climb || w.floors)) return null;
  const now = weeks.at(-1);
  return panel({ title: 'Time on feet', class: 'col-12' },
    h('p', { class: 'muted small' }, 'Runs, walks, hikes and stairs. Floors cover the whole day.'),
    h('div', { class: 'ebc-feet' },
      h('div', { class: 'stack' },
        h('div', { class: 'stat-row' },
          stat({ label: 'This week', value: minutesText(now.minutes) }),
          stat({ label: 'Distance', value: formatDistance(now.km, units) }),
          has(now.climb) && stat({ label: 'Climb', value: formatNumber(now.climb), unit: 'm' }),
          has(now.floors) && stat({ label: 'Floors', value: formatNumber(now.floors) })),
        barChart({
          labels: weeks.map((w, i) => (i === weeks.length - 1 ? 'Now' : formatDay(w.week, { month: 'numeric', day: 'numeric' }))),
          series: [{ name: 'On feet', values: weeks.map((w) => Number((w.minutes / 60).toFixed(1))), color: 'cyan' }],
          height: 200, unit: 'h', label: 'Hours on your feet per week',
        })),
      h('div', null, h('h3', null, 'Long efforts'),
        efforts.length ? h('div', { class: 'rows' }, efforts.slice(0, SHOWN).map((w) => dataRow({
          title: `${nameOf(w)}, ${formatDay(w.date, SHORT_DATE)}`, badge: withSource(w), meta: recordedText(w, units),
        }))) : h('p', { class: 'muted' }, 'No hike, stair session or walk over an hour in the last eight weeks.'))));
}
