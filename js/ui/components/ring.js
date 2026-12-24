import { h, svg, nextId } from '../dom.js';

const COLORS = { cyan: 'var(--cyan)', violet: 'var(--violet)', ok: 'var(--ok)', warn: 'var(--warn)' };
export const ringColor = (name) => COLORS[name] ?? name ?? COLORS.cyan;

const rad = (deg) => (deg * Math.PI) / 180;

/** SVG arc path. Angles in degrees, clockwise from 12 o'clock. */
export function arcPath(cx, cy, r, from, sweep) {
  const point = (deg) => `${(cx + r * Math.sin(rad(deg))).toFixed(2)} ${(cy - r * Math.cos(rad(deg))).toFixed(2)}`;
  return `M${point(from)}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${point(from + sweep)}`;
}

const clamp = (v) => Math.min(100, Math.max(0, Number(v) || 0));

/**
 * A band of gauge ticks lit up to `value`. The lit band is revealed by a mask, so drawing in is one stroke animation.
 * @returns {SVGElement[]} nodes to place in an <svg>
 */
export function tickBand({ cx, cy, r, from, sweep, value, stroke, color, pitch = 5, tick = 1.8, needle = true }) {
  const pct = clamp(value);
  const d = arcPath(cx, cy, r, from, sweep);
  const count = Math.max(8, Math.round((2 * Math.PI * r * (sweep / 360)) / pitch));
  const dash = `${tick / pitch} ${1 - tick / pitch}`;
  const maskId = nextId('ring-mask');
  // pathLength = count puts one tick at the start of every unit.
  const band = (cls, strokeColor, mask) => svg('path', {
    class: cls, d, pathLength: count, 'stroke-dasharray': dash, 'stroke-width': stroke, stroke: strokeColor, fill: 'none', mask,
  });
  return [
    svg('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: cx * 2, height: cy * 2 },
      svg('path', {
        class: 'ring-sweep', d, pathLength: 100, fill: 'none', stroke: '#fff', 'stroke-width': stroke + 2,
        'stroke-dasharray': `${pct} 200`, style: { '--sweep': pct },
      })),
    band('ring-ticks', 'var(--tick-off)'),
    pct > 0 && band('ring-lit', color, `url(#${maskId})`),
    needle && pct > 0 && svg('line', {
      class: 'ring-needle', x1: cx, x2: cx, y1: cy - r - stroke / 2 - 2, y2: cy - r + stroke / 2 + 4,
      stroke: 'var(--text-1)', 'stroke-width': 2.5, 'stroke-linecap': 'round',
      style: { '--from': `${from}deg`, '--to': `${from + (sweep * pct) / 100}deg`, transformOrigin: `${cx}px ${cy}px` },
    }),
  ].filter(Boolean);
}

/**
 * Tick-mark gauge. Below 80 px it becomes a plain arc, since ticks blur at that size.
 * @param {object} o
 * @param {number|null} o.value 0 to 100; null shows a dash
 * @param {number} [o.size] px @param {number} [o.stroke] band thickness
 * @param {'cyan'|'violet'|'ok'|'warn'} [o.color]
 * @param {string} [o.label] accessible name (not drawn)
 * @param {string} [o.sub] short text under the number
 * @param {string} [o.unit] defaults to "%"; pass '' for a score
 * @param {boolean} [o.animate] draw in from 0
 * @returns {HTMLElement}
 */
export function ring({ value, size = 120, stroke = 8, color = 'cyan', label = 'Progress', sub, unit = '%', animate = false }) {
  const known = value !== null && value !== undefined && !Number.isNaN(Number(value));
  const pct = clamp(value);
  const c = size / 2;
  const small = size < 80;
  const r = c - stroke / 2 - (small ? 1 : 3);
  const paint = ringColor(color);
  const FROM = 225;
  const SWEEP = 270;

  const art = small
    ? [
      svg('path', { d: arcPath(c, c, r, FROM, SWEEP), stroke: 'var(--tick-off)', 'stroke-width': stroke, fill: 'none' }),
      pct > 0 && svg('path', {
        class: 'ring-sweep', d: arcPath(c, c, r, FROM, SWEEP), pathLength: 100, stroke: paint, 'stroke-width': stroke, fill: 'none',
        'stroke-dasharray': `${pct} 200`, style: { '--sweep': pct },
      }),
    ]
    : tickBand({ cx: c, cy: c, r, from: FROM, sweep: SWEEP, value: pct, stroke, color: paint, pitch: size >= 160 ? 6 : 5 });

  return h('div', {
    class: ['ring', small && 'ring--small', animate && 'ring--animate'], role: 'img',
    'aria-label': `${label}: ${known ? `${Math.round(pct)}${unit === '%' ? ' percent' : unit ? ` ${unit}` : ' out of 100'}` : 'no data yet'}${sub ? `, ${sub}` : ''}`,
    style: { width: `${size}px`, height: `${size}px`, '--ring-size': `${size}px` },
  },
  svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, 'aria-hidden': 'true' }, art),
  h('div', { class: 'ring-center' },
    h('span', { class: 'ring-value' }, known ? String(Math.round(pct)) : '–', known && unit && h('span', { class: 'ring-unit' }, unit)),
    sub && !small && h('span', { class: 'ring-sub' }, sub)));
}
