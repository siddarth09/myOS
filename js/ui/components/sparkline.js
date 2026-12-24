import { h, svg } from '../dom.js';
import { formatNumber } from '../../util/format.js';
import { chartColor } from './chart-parts.js';

/**
 * A small trend line. Its accessible name states the first, last and range, so it needs no axis.
 * @param {{values:Array<number|null>, width?:number, height?:number, color?:string, label:string, unit?:string}} o
 */
export function sparkline({ values, width = 120, height = 32, color = 'cyan', label, unit = '' }) {
  const points = values.map((v, i) => ({ v: v === null || v === undefined ? null : Number(v), i })).filter((p) => p.v !== null && !Number.isNaN(p.v));
  const fmt = (v) => `${formatNumber(v, Number.isInteger(v) ? 0 : 1)}${unit ? ` ${unit}` : ''}`;
  if (!points.length) return h('span', { class: 'sparkline sparkline--empty muted small' }, 'No data yet');
  const nums = points.map((p) => p.v);
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const pad = 6;
  const x = (i) => (values.length < 2 ? width - pad : pad + (i / (values.length - 1)) * (width - 2 * pad));
  const y = (v) => (max === min ? height / 2 : height - pad - ((v - min) / (max - min)) * (height - 2 * pad));
  const last = points.at(-1);
  const paint = chartColor(color);
  const name = `${label}: ${points.length < 2 ? fmt(last.v) : `from ${fmt(points[0].v)} to ${fmt(last.v)}, low ${fmt(min)}, high ${fmt(max)}`}`;
  return svg('svg', { class: 'sparkline', viewBox: `0 0 ${width} ${height}`, width, height, role: 'img', 'aria-label': name },
    svg('title', null, name),
    points.length > 1 && svg('path', {
      d: points.map((p, n) => `${n ? 'L' : 'M'}${x(p.i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(''),
      fill: 'none', stroke: paint, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }),
    svg('circle', { cx: x(last.i), cy: y(last.v), r: 4, fill: paint, stroke: 'var(--bg-1)', 'stroke-width': 2 }));
}
