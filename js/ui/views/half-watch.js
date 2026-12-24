/** What a watch or phone adds to half marathon training: walks beside the runs, VO2 max and resting heart rate. */
import { h } from '../dom.js';
import { barChart, dataRow, lineChart, panel, stat } from '../components/index.js';
import { addDays, formatDay, startOfWeek } from '../../util/dates.js';
import { formatDistance, formatNumber, formatPace, kmToMi, plural } from '../../util/format.js';
import { allWalks } from '../../core/training-match.js';
import { SHORT_DATE } from './half-shared.js';
import { withSource } from './health-source.js';

const WEEKS = 12;
const WALKS_SHOWN = 4;
const has = (v) => v !== null && v !== undefined;

/** Pace, heart rate and climb, whichever were recorded. */
export const effortText = ({ avg_hr: avg, max_hr: max, elevation_m: climb }) => [
  has(avg) && `average ${avg} bpm`, has(max) && `highest ${max} bpm`, climb > 0 && `${formatNumber(climb)} m climb`,
].filter(Boolean).join(', ');

export const minutesText = (n) => (n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`);

const total = (rows, column) => rows.reduce((sum, r) => sum + (Number(r[column]) || 0), 0);

/** Walks are easy training, so they are counted, but never as running distance. */
export function walksPanel({ workouts, units, todayIso }) {
  const walks = allWalks(workouts);
  if (!walks.length) return null;
  const monday = startOfWeek(todayIso);
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(monday, 7 * (i - 7)));
  const of = (week) => walks.filter((w) => w.date >= week && w.date <= addDays(week, 6));
  const shown = (km) => Number((units === 'mi' ? kmToMi(km) : km).toFixed(1));
  const now = of(monday);
  return panel({ title: 'Walks', class: 'col-7' },
    h('p', { class: 'muted small' }, 'Walks count as time on your feet. They are not part of your running distance.'),
    h('div', { class: 'stat-row' },
      stat({ label: 'Walks this week', value: now.length }),
      stat({ label: 'Distance', value: formatDistance(total(now, 'distance_km'), units) }),
      stat({ label: 'Time', value: minutesText(Math.round(total(now, 'duration_min'))) })),
    barChart({
      labels: weeks.map((w) => (w === monday ? 'Now' : formatDay(w, { month: 'numeric', day: 'numeric' }))),
      series: [{ name: 'Walked', values: weeks.map((w) => shown(total(of(w), 'distance_km'))), color: 'ok' }],
      height: 160, unit: units, label: 'Distance walked per week',
    }),
    h('div', { class: 'rows' }, walks.slice(0, WALKS_SHOWN).map((w) => dataRow({
      title: `${w.distance_km ? formatDistance(w.distance_km, units) : plural(Math.round(w.duration_min ?? 0), 'minute')}, ${formatDay(w.date, SHORT_DATE)}`, badge: withSource(w),
      meta: [w.distance_km && w.duration_min && minutesText(Math.round(w.duration_min)), effortText(w)].filter(Boolean).join(', '),
      value: w.distance_km > 0 && w.duration_min ? formatPace((w.duration_min * 60) / w.distance_km, units) : null,
    }))),
    walks.length > WALKS_SHOWN && h('p', { class: 'muted small' }, 'Every walk is on the Fitness page.'));
}

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

/** Weekly means of a column, oldest first, null for a week without a value. */
function weekly(rows, column, monday) {
  return Array.from({ length: WEEKS }, (_, i) => addDays(monday, 7 * (i - WEEKS + 1))).map((week) => mean(
    rows.filter((r) => has(r[column]) && r.date >= week && r.date <= addDays(week, 6)).map((r) => Number(r[column]))));
}

/**
 * Two slow numbers that show whether the training works.
 * @param {{ days: object[], metrics: object[], todayIso: string }} o days: health_days. metrics: body_metrics
 */
export function enginePanel({ days, metrics, todayIso }) {
  const monday = startOfWeek(todayIso);
  // One kind of estimate per line: the two are measured differently.
  const column = days.some((d) => has(d.vo2_max)) ? 'vo2_max' : 'run_vo2_max';
  const lines = [
    { title: 'VO2 max', unit: 'ml/kg/min', rows: days, column, digits: 1, color: 'cyan', note: column === 'vo2_max' ? 'Estimated by your watch' : 'Estimated from your runs' },
    { title: 'Resting heart rate', unit: 'bpm', rows: metrics, column: 'resting_hr', digits: 0, color: 'violet', note: 'Measured by your watch' },
  ].filter((l) => l.rows.some((r) => has(r[l.column])));
  if (!lines.length) return null;
  const labels = Array.from({ length: WEEKS }, (_, i) => formatDay(addDays(monday, 7 * (i - WEEKS + 1)), { month: 'numeric', day: 'numeric' }));
  return panel({ title: 'Endurance trend', class: 'col-5' },
    h('p', { class: 'muted small' }, 'With steady training VO2 max tends to rise and resting heart rate to fall, over months rather than days. The lines show weekly averages.'),
    lines.map((l) => {
      const values = weekly(l.rows, l.column, monday);
      const latest = l.rows.filter((r) => has(r[l.column])).reduce((a, b) => (b.date > a.date ? b : a));
      return h('div', { class: 'trend' },
        stat({ label: l.title, value: formatNumber(Number(latest[l.column]), l.digits), unit: l.unit, note: `${l.note}, latest ${formatDay(latest.date, SHORT_DATE)}` }),
        values.filter(has).length > 1 && lineChart({
          labels, series: [{ name: l.title, values: values.map((v) => (has(v) ? Number(v.toFixed(1)) : null)), color: l.color }], height: 140, unit: l.unit, label: `${l.title}, weekly average`,
        }));
    }));
}
