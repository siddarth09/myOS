/** Body measurements: latest values with trends, and the log behind them. */
import { h } from '../dom.js';
import { emptyState, formModal, panel, sparkline } from '../components/index.js';
import { formatNumber } from '../../util/format.js';
import { askDelete, dayName, rowList, shortDay } from './habits-kit.js';

export const METRICS = [
  { key: 'weight_kg', label: 'Weight', unit: 'kg', min: 20, max: 300 },
  { key: 'waist_cm', label: 'Waist', unit: 'cm', min: 20, max: 250 },
  { key: 'chest_cm', label: 'Chest', unit: 'cm', min: 20, max: 250 },
  { key: 'arm_cm', label: 'Arm', unit: 'cm', min: 10, max: 100 },
  { key: 'thigh_cm', label: 'Thigh', unit: 'cm', min: 10, max: 150 },
  { key: 'resting_hr', label: 'Resting heart rate', unit: 'bpm', min: 25, max: 200, step: 1 },
];
const TREND_POINTS = 20;
const has = (v) => v !== null && v !== undefined;
const fmt = (v, unit) => `${formatNumber(v, 1)} ${unit}`;

/** One row per day: saving onto a day that already has one adds to it. */
export function openBodyForm(repo, metrics, entry) {
  const today = repo.today();
  const existing = entry ?? metrics.find((m) => m.date === today);
  formModal({
    title: existing ? 'Edit measurements' : 'Log measurements',
    submitLabel: 'Save measurements',
    values: existing ?? { date: today },
    fields: [
      { label: 'Date', name: 'date', type: 'date', required: true, max: today, wide: true },
      ...METRICS.map((m) => ({ label: m.label, name: m.key, type: 'number', suffix: m.unit, min: m.min, max: m.max, step: m.step ?? 'any', inputmode: m.step ? 'numeric' : 'decimal' })),
    ],
    onSubmit: async (data) => {
      if (!METRICS.some((m) => has(data[m.key]))) throw new Error('Enter at least one measurement.');
      const other = metrics.find((m) => m.date === data.date && m.id !== existing?.id);
      if (!other) {
        // Changing the date of today's entry, opened as a new log, starts another day instead of moving today's.
        const id = existing && (entry || data.date === existing.date) ? existing.id : undefined;
        await repo.save('body_metrics', id ? { id, ...data } : data);
        return;
      }
      if (entry) throw new Error(`${dayName(data.date, today)} already has measurements. Edit that entry instead.`);
      await repo.save('body_metrics', { id: other.id, date: data.date, ...Object.fromEntries(METRICS.filter((m) => has(data[m.key])).map((m) => [m.key, data[m.key]])) });
    },
    onDelete: existing && (() => repo.remove('body_metrics', existing.id)),
    deleteLabel: 'Delete entry',
  });
}

/** @param {{repo: object, metrics: object[], today: string, ui: object, redraw: () => void}} o metrics newest first */
export function bodyPanel({ repo, metrics, today, ui, redraw }) {
  const log = () => { openBodyForm(repo, metrics); };
  if (!metrics.length) {
    return panel({ title: 'Body' }, emptyState({ title: 'No measurements yet', body: 'Log your weight or resting heart rate. Two entries make a trend.', actionLabel: 'Log measurements', onAction: log }));
  }
  const readings = METRICS.map((m) => ({ ...m, points: metrics.filter((row) => has(row[m.key])).slice(0, TREND_POINTS).reverse() })).filter((m) => m.points.length);
  return panel({ title: 'Body', actions: [{ label: 'Log measurements', icon: 'plus', onClick: log }] },
    h('div', { class: 'metrics' }, readings.map(({ key, label, unit, points }) => {
      const last = points.at(-1);
      const change = Number(last[key]) - Number(points[0][key]);
      const note = points.length < 2 ? dayName(last.date, today)
        : `${Math.abs(change) < 0.05 ? 'No change' : `${change > 0 ? '+' : '−'}${fmt(Math.abs(change), unit)}`} since ${shortDay(points[0].date)}`;
      return h('div', { class: 'metric' },
        h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-value' }, formatNumber(last[key], 1), h('span', { class: 'stat-unit' }, unit)), h('span', { class: 'stat-note' }, note)),
        points.length > 1 && sparkline({ values: points.map((p) => p[key]), width: 110, height: 40, label, unit }));
    })),
    h('details', { class: 'log-details' }, h('summary', null, `All entries (${metrics.length})`),
      rowList({
        rows: metrics, state: ui, key: 'body', redraw, noun: 'entries',
        toRow: (row) => ({
          title: dayName(row.date, today), meta: METRICS.filter((m) => has(row[m.key])).map((m) => `${m.label.toLowerCase()} ${fmt(row[m.key], m.unit)}`).join(', '),
          onEdit: () => openBodyForm(repo, metrics, row), onDelete: () => askDelete(repo, 'body_metrics', row, 'these measurements'),
        }),
      })));
}
