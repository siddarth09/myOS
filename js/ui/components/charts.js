/**
 * Bar and line charts as SVG. Both take:
 *   labels: string[]                           one per column
 *   series: [{ name, values, color }]          color: cyan, violet, amber, ok, muted (use muted for a plan, budget or comparison)
 *   height, unit, label                        label is the accessible title; put a visible one in the panel heading
 *   format: (value) => string                  optional, for the tooltip and table, e.g. money or duration
 *   target: { value, label }                   optional dashed reference line
 * Values are read by hover, tap, arrow keys or the table under the chart.
 */
import { svg } from '../dom.js';
import { chartFrame } from './chart-parts.js';

const MAX_BAR = 24;
const GAP = 2;

/** Rounded at the data end, square on the baseline. */
function barPath(x, y, w, base) {
  const down = y > base;
  const height = Math.abs(base - y);
  const r = Math.min(4, w / 2, height);
  const s = down ? -1 : 1;
  return `M${x} ${base}V${y + s * r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + s * r}V${base}Z`;
}

/** @returns {HTMLElement} */
export function barChart(options) {
  return chartFrame(options, ({ x, y, band, series, isNum }) => {
    const n = series.length;
    const w = Math.max(2, Math.min(MAX_BAR, (band * 0.72 - GAP * (n - 1)) / n));
    const group = w * n + GAP * (n - 1);
    return series.flatMap((s, si) => s.values.map((v, i) => isNum(v) && Number(v) !== 0 && svg('path', {
      d: barPath(x(i) - group / 2 + si * (w + GAP), y(Number(v)), w, y(0)), fill: s.paint,
    })));
  }, { fromZero: true, line: false });
}

/** Gaps in the data (null) break the line. The scale may start above zero; the axis says where. @returns {HTMLElement} */
export function lineChart(options) {
  return chartFrame(options, ({ x, y, series, isNum }) => series.map((s) => {
    let d = '';
    let pen = false;
    const alone = [];
    s.values.forEach((v, i) => {
      if (!isNum(v)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(Number(v)).toFixed(1)}`;
      if (!pen && !isNum(s.values[i + 1])) alone.push(i);
      pen = true;
    });
    const last = s.values.findLastIndex(isNum);
    if (last >= 0 && !alone.includes(last)) alone.push(last);
    return [
      svg('path', { d, fill: 'none', stroke: s.paint, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      alone.map((i) => svg('circle', { cx: x(i), cy: y(Number(s.values[i])), r: 4, fill: s.paint, stroke: 'var(--bg-1)', 'stroke-width': 2 })),
    ];
  }), { fromZero: options.fromZero ?? false, line: true });
}
