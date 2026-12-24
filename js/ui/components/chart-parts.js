/** Shared pieces of the bar and line charts: scale, axes, tooltip, legend, table view. */
import { h, svg, mount } from '../dom.js';

const COLORS = {
  cyan: 'var(--chart-cyan)', violet: 'var(--chart-violet)', amber: 'var(--chart-amber)', warn: 'var(--chart-amber)',
  ok: 'var(--chart-ok)', muted: 'var(--chart-muted)',
};
/** Order for series that do not name a color. */
export const SERIES_ORDER = ['cyan', 'violet', 'amber', 'ok'];
export const chartColor = (name) => COLORS[name] ?? name ?? COLORS.cyan;

const isNum = (v) => v !== null && v !== undefined && !Number.isNaN(Number(v));

/** Round tick values from 0 (or a rounded minimum) up to at least max. `whole` keeps counts off half steps. */
export function niceTicks(min, max, count = 4, whole = false) {
  if (max <= min) max = min + 1;
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough && (!whole || Number.isInteger(s))) ?? 1;
  const ticks = [];
  for (let t = Math.floor(min / step) * step; t < max + step * 0.999; t += step) ticks.push(Number(t.toFixed(6)));
  return ticks;
}

/** Center of a middle-anchored axis label, moved inward when it would run off the drawing. */
function keepIn(text, x, width) {
  const half = (String(text).length * 6.6) / 2 + 1;
  return Math.max(half, Math.min(width - half, x));
}

const compact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const big = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const defaultFormat = (unit) => (v) => `${compact.format(v)}${unit ? ` ${unit}` : ''}`;

/**
 * Frame shared by both charts. Redraws at the container's real width so text keeps its size on a phone.
 * @param {object} o chart options
 * @param {(ctx: object) => SVGElement[]} drawMarks
 * @param {{fromZero: boolean, line: boolean}} kind
 */
export function chartFrame(o, drawMarks, kind) {
  const { labels, height = 180, unit = '', label, target } = o;
  let unnamed = 0;
  const series = o.series.map((s) => ({ ...s, paint: chartColor(s.color ?? SERIES_ORDER[unnamed++ % SERIES_ORDER.length]) }));
  const format = o.format ?? defaultFormat(unit);
  const all = series.flatMap((s) => s.values).filter(isNum).map(Number);
  const root = h('figure', { class: 'chart' });
  if (!all.length) {
    return mount(root, h('p', { class: 'chart-empty muted' }, `${label}: no data yet.`));
  }

  const peak = Math.max(...all, target?.value ?? -Infinity);
  const low = Math.min(...all, target?.value ?? Infinity);
  const ticks = niceTicks(kind.fromZero || low < 0 ? Math.min(0, low) : low, peak, 4, all.every(Number.isInteger));
  const lo = ticks[0];
  const hi = ticks.at(-1);
  const axisText = (t) => (hi >= 10000 ? big.format(t) : compact.format(t));
  const summary = `${label}. ${series.map((s) => {
    const vals = s.values.map((v, i) => ({ v, i })).filter((p) => isNum(p.v));
    if (!vals.length) return `${s.name}: no data`;
    const top = vals.reduce((a, b) => (Number(b.v) > Number(a.v) ? b : a));
    const last = vals.at(-1);
    return `${s.name}: latest ${format(Number(last.v))} (${labels[last.i]}), highest ${format(Number(top.v))} (${labels[top.i]})`;
  }).join('. ')}.`;

  const plot = h('div', { class: 'chart-plot', role: 'img', tabindex: '0', 'aria-label': summary, style: { height: `${height}px` } });
  const tip = h('div', { class: 'chart-tip', hidden: true, 'aria-hidden': 'true' });
  const legend = series.length > 1 && h('ul', { class: 'chart-legend' }, series.map((s) => h('li', null,
    h('span', { class: kind.line ? 'key-line' : 'key-box', style: { background: s.paint } }), s.name)));
  const table = h('details', { class: 'chart-table' }, h('summary', null, 'View as table'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('caption', { class: 'sr-only' }, label),
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, ''), series.map((s) => h('th', { scope: 'col', class: 'num' }, s.name)))),
      h('tbody', null, labels.map((l, i) => h('tr', null, h('th', { scope: 'row' }, l),
        series.map((s) => h('td', { class: 'num' }, isNum(s.values[i]) ? format(Number(s.values[i])) : '–'))))))));
  mount(root, legend, h('div', { class: 'chart-stage' }, plot, tip), target && h('p', { class: 'sr-only' }, `${target.label ?? 'Target'}: ${format(target.value)}`), table);

  let active = -1;
  let ctx;

  function draw(width) {
    const left = Math.max(...ticks.map((t) => axisText(t).length)) * 7 + 10;
    const box = { left, right: width - 6, top: target ? 18 : 10, bottom: height - 24 };
    const band = (box.right - box.left) / labels.length;
    const x = (i) => box.left + band * (i + 0.5);
    const y = (v) => box.bottom - ((v - lo) / (hi - lo)) * (box.bottom - box.top);
    ctx = { box, band, x, y, series, isNum, width, height };
    const longest = Math.max(...labels.map((l) => String(l).length)) * 6.6 + 10;
    const every = Math.max(1, Math.ceil(longest / band));
    const lastShown = labels.length - 1;
    mount(plot, svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, 'aria-hidden': 'true' },
      ticks.map((t) => [
        svg('line', { class: t === 0 ? 'chart-base' : 'chart-grid', x1: box.left, x2: box.right, y1: y(t), y2: y(t) }),
        svg('text', { class: 'chart-axis', x: box.left - 8, y: y(t), 'text-anchor': 'end', 'dominant-baseline': 'central' }, axisText(t)),
      ]),
      svg('rect', { class: 'chart-cursor', y: box.top, height: box.bottom - box.top, width: 0, visibility: 'hidden' }),
      kind.line ? null : drawMarks(ctx),
      target && [
        svg('line', { class: 'chart-target', x1: box.left, x2: box.right, y1: y(target.value), y2: y(target.value) }),
        svg('text', { class: 'chart-axis chart-target-label', x: box.right, y: y(target.value) - 7, 'text-anchor': 'end' }, `${target.label ?? 'Target'} ${format(target.value)}`),
      ],
      kind.line ? drawMarks(ctx) : null,
      // Count back from the newest label so the latest period is always named.
      labels.map((l, i) => (lastShown - i) % every === 0 && svg('text', { class: 'chart-axis', x: keepIn(l, x(i), width), y: height - 6, 'text-anchor': 'middle' }, l))));
    if (active >= 0) show(active);
  }

  function show(i) {
    active = Math.max(0, Math.min(labels.length - 1, i));
    const cursor = plot.querySelector('.chart-cursor');
    const w = kind.line ? 1 : ctx.band;
    cursor.setAttribute('x', ctx.x(active) - w / 2);
    cursor.setAttribute('width', w);
    cursor.setAttribute('visibility', 'visible');
    mount(tip, h('div', { class: 'chart-tip-title' }, labels[active]), series.map((s) => h('div', { class: 'chart-tip-row' },
      h('span', { class: 'key-line', style: { background: s.paint } }),
      h('strong', null, isNum(s.values[active]) ? format(Number(s.values[active])) : '–'), h('span', null, s.name))));
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(ctx.width - half, ctx.x(active)))}px`;
    plot.setAttribute('aria-label', `${labels[active]}: ${series.map((s) => `${s.name} ${isNum(s.values[active]) ? format(Number(s.values[active])) : 'no data'}`).join(', ')}`);
  }
  function hide() {
    active = -1;
    tip.hidden = true;
    plot.querySelector('.chart-cursor')?.setAttribute('visibility', 'hidden');
    plot.setAttribute('aria-label', summary);
  }

  plot.addEventListener('pointermove', (e) => show(Math.floor((e.clientX - plot.getBoundingClientRect().left - ctx.box.left) / ctx.band)));
  plot.addEventListener('pointerdown', (e) => show(Math.floor((e.clientX - plot.getBoundingClientRect().left - ctx.box.left) / ctx.band)));
  plot.addEventListener('pointerleave', () => { if (document.activeElement !== plot || !plot.matches(':focus-visible')) hide(); });
  plot.addEventListener('focus', () => { if (plot.matches(':focus-visible')) show(labels.length - 1); });
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move) { e.preventDefault(); show(active < 0 ? labels.length - 1 : active + move); }
    else if (e.key === 'Home') { e.preventDefault(); show(0); }
    else if (e.key === 'End') { e.preventDefault(); show(labels.length - 1); }
  });

  let drawn = 0;
  new ResizeObserver(([entry]) => {
    const width = Math.floor(entry.contentRect.width);
    if (width > 40 && width !== drawn) { drawn = width; draw(width); }
  }).observe(plot);
  draw(600); // a sensible first drawing, corrected as soon as the real width is known
  return root;
}
