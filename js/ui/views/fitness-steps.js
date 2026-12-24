/** Steps of the last seven days. They only come from Google Health; there is no form for them. */
import { h } from '../dom.js';
import { barChart, panel, stat } from '../components/index.js';
import { addDays, formatDay } from '../../util/dates.js';
import { formatNumber, plural } from '../../util/format.js';

const DAYS = 7;

/** @param {{ steps: object[], today: string }} o */
export function stepsPanel({ steps, today }) {
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i - DAYS + 1));
  const byDay = new Map(steps.map((s) => [s.date, Number(s.steps)]));
  const known = days.filter((iso) => byDay.has(iso));
  if (!known.length) {
    return panel({ title: 'Steps' },
      h('p', { class: 'muted' }, steps.length ? 'No steps arrived in the last 7 days. Open the Google Health app on your phone, then sync in Settings.' : 'Daily steps arrive by themselves once Google Health is connected.'),
      h('div', null, h('a', { class: 'btn btn--ghost btn--sm', href: '#settings' }, steps.length ? 'Open Settings' : 'Connect Google Health')));
  }
  const average = known.reduce((sum, iso) => sum + byDay.get(iso), 0) / known.length;
  return panel({ title: 'Steps' },
    stat({ label: 'Average, last 7 days', value: formatNumber(average), note: `From ${plural(known.length, 'day')} with data. Today so far: ${byDay.has(today) ? formatNumber(byDay.get(today)) : 'nothing yet'}.` }),
    barChart({
      labels: days.map((iso) => formatDay(iso, { weekday: 'short' })), series: [{ name: 'Steps', values: days.map((iso) => byDay.get(iso) ?? 0), color: 'cyan' }],
      height: 150, label: 'Steps per day, last 7 days', format: (v) => formatNumber(v),
    }));
}
