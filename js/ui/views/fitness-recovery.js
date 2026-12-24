/** Recovery: last night's sleep, and the body's slow signals against Sid's own recent weeks. Loads css/views/recovery.css. */
import { h } from '../dom.js';
import { emptyState, panel, sparkline } from '../components/index.js';
import { addDays, formatDay } from '../../util/dates.js';
import { formatNumber } from '../../util/format.js';
import { againstUsual, series } from '../../core/baseline.js';

const NIGHTS = 7;
const TREND_DAYS = 28;
/** A value older than this says so, instead of passing for today's. */
const FRESH_DAYS = 2;

/** least: the smallest difference worth calling a difference. days and needs: see againstUsual(). */
const SIGNALS = [
  { from: 'days', column: 'hrv_ms', label: 'Heart rate variability', unit: 'ms', digits: 0, least: 3 },
  { from: 'metrics', column: 'resting_hr', label: 'Resting heart rate', unit: 'bpm', digits: 0, least: 2 },
  { from: 'days', column: 'spo2_pct', label: 'Blood oxygen asleep', unit: '%', digits: 1, least: 1 },
  { from: 'days', column: 'respiratory_rate', label: 'Breathing rate asleep', unit: 'per min', digits: 1, least: 0.5 },
  { from: 'days', column: 'skin_temp_delta_c', label: 'Skin temperature asleep', unit: '°C', digits: 1, least: 0.3, signed: true },
  { from: 'days', column: 'vo2_max', label: 'VO2 max', unit: 'ml/kg/min', digits: 1, least: 0.5, days: 90, needs: 4 },
  { from: 'days', column: 'run_vo2_max', label: 'VO2 max from runs', unit: 'ml/kg/min', digits: 1, least: 0.5, days: 90, needs: 4, unless: 'vo2_max' },
];
const STAGES = [['deep', 'Deep'], ['rem', 'REM'], ['light', 'Light'], ['awake', 'Awake']];
const minutesText = (n) => (n >= 60 ? `${Math.floor(n / 60)} h ${Math.round(n % 60)} min` : `${Math.round(n)} min`);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

function signalRow(signal, rows, today) {
  const { column, label, unit, digits, least, days = TREND_DAYS, needs, signed } = signal;
  const at = againstUsual(rows, column, { today, days, needs, least });
  if (!at) return null;
  const show = (v) => `${signed && Number(v.toFixed(digits)) > 0 ? '+' : ''}${formatNumber(v, digits)}`;
  const words = { low: 'Below your usual', high: 'Above your usual', usual: 'In your usual range' }[at.state];
  const day = at.date < addDays(today, -FRESH_DAYS) ? `Measured ${formatDay(at.date, { month: 'short', day: 'numeric' })}. ` : '';
  const byDate = new Map(at.points.map((p) => [p.date, p.value]));
  return h('li', { class: 'recovery-row' },
    h('div', { class: 'recovery-main' },
      h('span', { class: 'recovery-label' }, label),
      h('span', { class: 'recovery-usual' }, day, words ? `${words}, ${show(at.low)} to ${show(at.high)}` : 'Your usual range appears after a few more readings')),
    h('div', { class: 'recovery-trend' }, at.points.length > 1 && sparkline({
      values: Array.from({ length: days + 1 }, (_, i) => byDate.get(addDays(today, i - days)) ?? null), label, unit, width: 96, height: 32, color: 'cyan',
    })),
    h('span', { class: 'recovery-value' }, show(at.value), h('span', { class: 'stat-unit' }, unit)));
}

/** Last night in stages, beside the average of the nights before it. */
function sleepBlock(days, sleep, today) {
  const nights = days.filter((d) => !d.deleted_at && d.date <= today && d.date > addDays(today, -NIGHTS - 1) && STAGES.slice(0, 3).some(([s]) => d[`sleep_${s}_min`] > 0))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const hours = series(sleep, 'hours', addDays(today, -NIGHTS), today);
  if (!nights.length && !hours.length) return null;
  const last = nights[0];
  const minutes = (night, stage) => Number(night[`sleep_${stage}_min`]) || 0;
  const usual = (stage) => (nights.length > 3 ? mean(nights.slice(1).map((n) => minutes(n, stage))) : null);
  const total = last && STAGES.reduce((sum, [s]) => sum + minutes(last, s), 0);
  // The sleep log is what Sid may have corrected, so the hours come from there.
  const night = hours.find((x) => x.date === last?.date) ?? hours.at(-1);
  const date = last?.date ?? night.date;
  return h('div', { class: 'recovery-sleep' },
    h('h3', null, date === today ? 'Last night' : `Night to ${formatDay(date)}`),
    night && night.date === date && h('p', { class: 'recovery-hours' }, minutesText(night.value * 60), h('span', { class: 'stat-unit' }, 'asleep')),
    last && h('div', { class: 'stage-bar', 'aria-hidden': 'true' }, STAGES.map(([s]) => minutes(last, s) > 0 && h('span', { dataset: { stage: s }, style: { flexGrow: String(minutes(last, s) / total) } }))),
    last && h('ul', { class: 'stage-list' }, STAGES.map(([s, label]) => h('li', { dataset: { stage: s } },
      h('span', { class: 'stage-name' }, label), h('span', { class: 'stage-time' }, minutesText(minutes(last, s))),
      usual(s) !== null && h('span', { class: 'stage-usual' }, `usually ${minutesText(usual(s))}`)))),
    last?.sleep_in_bed_min > 0 && h('p', { class: 'muted small' }, `${minutesText(last.sleep_in_bed_min)} from falling asleep to getting up.`),
    !last && h('p', { class: 'muted small' }, 'Your watch did not record sleep stages for this night.'));
}

/**
 * @param {{ days: object[], sleep: object[], metrics: object[], today: string }} o rows of health_days, sleep_logs and body_metrics, any order
 * @returns {HTMLElement}
 */
export function recoveryPanel({ days, sleep, metrics, today }) {
  const rows = { days, metrics };
  const list = SIGNALS.filter((s) => !(s.unless && series(days, s.unless, addDays(today, -90), today).length)).map((s) => signalRow(s, rows[s.from], today)).filter(Boolean);
  const night = sleepBlock(days, sleep, today);
  if (!list.length && !night) {
    return panel({ title: 'Recovery' }, emptyState({
      title: 'Nothing measured yet', body: 'Sleep stages, heart rate variability and other signals appear here when a watch sends them to Google Health.',
    }));
  }
  return panel({ title: 'Recovery', class: 'recovery' },
    h('div', { class: ['recovery-grid', !(night && list.length) && 'recovery-grid--one'] }, night, list.length > 0 && h('div', null,
      h('ul', { class: 'recovery-list' }, list),
      h('p', { class: 'muted small' }, 'Compared with your own last four weeks, or three months for VO2 max. These are watch estimates, not a diagnosis.'))));
}
