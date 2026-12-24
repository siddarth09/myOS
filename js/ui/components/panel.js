/** Small building blocks for views: headers, panels, rows, badges, switches, progress bars. */
import { h, nextId } from '../dom.js';
import { icon } from './icon.js';
import { ring as makeRing } from './ring.js';
import { button } from './modal.js';

/**
 * Module header. The h1 takes focus after navigation.
 * @param {{title:string, subtitle?:string|Node, ring?:Node|object, actions?:Array<Node|{label:string,onClick:Function,kind?:string,icon?:string}>}} o
 *   ring: an element, or options for ring()
 */
export function moduleHeader({ title, subtitle, ring, actions = [] }) {
  const gauge = ring && (ring instanceof Node ? ring : makeRing({ size: 104, stroke: 9, label: `${title} progress`, ...ring }));
  const buttons = actions.filter(Boolean).map((a) => (a instanceof Node ? a : button({ kind: 'primary', ...a })));
  return h('header', { class: 'module-header' }, gauge,
    h('div', { class: 'module-header-text' }, h('h1', { tabindex: '-1' }, title), subtitle && h('p', null, subtitle)),
    buttons.length > 0 && h('div', { class: 'btn-row' }, buttons));
}

/**
 * A titled section. class: '', 'panel--flat' or 'panel--raised', plus grid columns such as 'col-6'.
 * @param {{title?:string, actions?:Array<Node|object>, class?:string}} o
 */
export function panel({ title, actions = [], class: cls } = {}, ...children) {
  const id = title ? nextId('panel') : null;
  const controls = actions.filter(Boolean).map((a) => (a instanceof Node ? a : button({ small: true, ...a })));
  return h('section', { class: ['panel', cls], 'aria-labelledby': id },
    (title || controls.length > 0) && h('div', { class: 'panel-head' }, title && h('h2', { id }, title), controls.length > 0 && h('div', { class: 'cluster' }, controls)),
    children);
}

/** What to do next when there is nothing to show. */
export function emptyState({ title, body, actionLabel, onAction }) {
  return h('div', { class: 'empty' }, title && h('h3', null, title), body && h('p', null, body),
    actionLabel && button({ label: actionLabel, onClick: onAction }));
}

/**
 * One entry in a .rows list.
 * @param {{title:string|Node, meta?:string|Node, value?:string|Node, badge?:Node|string, onEdit?:Function, onDelete?:Function, done?:boolean, due?:boolean, lead?:Node}} o
 *   lead: an icon or checkbox before the text
 */
export function dataRow({ title, meta, value, badge: tag, onEdit, onDelete, done, due, lead }) {
  const name = typeof title === 'string' ? title : title?.textContent ?? 'entry';
  const action = (iconName, verb, fn) => fn && h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': `${verb} ${name}`, on: { click: fn } }, icon(iconName, 20));
  return h('div', { class: ['row', done && 'row--done', due && 'row--due'] }, lead,
    h('div', { class: 'row-main' },
      h('div', { class: 'cluster' }, h('span', { class: 'row-title' }, title), typeof tag === 'string' ? badge(tag) : tag),
      meta && h('div', { class: 'row-meta' }, meta)),
    value !== undefined && value !== null && h('span', { class: 'row-value' }, value),
    (onEdit || onDelete) && h('span', { class: 'row-actions' }, action('edit', 'Edit', onEdit), action('trash', 'Delete', onDelete)));
}

/** @param {string} text @param {'ok'|'warn'|'danger'|'cyan'|'violet'} [kind] */
export function badge(text, kind) {
  return h('span', { class: ['badge', kind && `badge--${kind}`] }, text);
}

/**
 * A choice of a few options, as radio buttons.
 * @param {{options:Array<{value:any,label:string}>, value:any, onChange?:(value:any)=>void, label:string, name?:string}} o
 *   name: set it to read the choice with formData()
 */
export function segmented({ options, value, onChange, label, name = nextId('seg') }) {
  return h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label }, options.map((o) => h('label', null,
    h('input', { type: 'radio', name, value: String(o.value), checked: o.value === value, on: { change: () => onChange?.(o.value) } }),
    h('span', null, o.label))));
}

/**
 * Linear meter.
 * @param {{value:number, max?:number, color?:'cyan'|'violet'|'ok'|'warn'|'danger', label:string, valueText?:string, showLabel?:boolean}} o
 *   showLabel draws the label and valueText above the bar
 */
export function progressBar({ value, max = 100, color = 'cyan', label, valueText, showLabel = false }) {
  const safe = Math.max(0, Number(value) || 0);
  const pct = max > 0 ? Math.min(100, (safe / max) * 100) : 0;
  const text = valueText ?? `${Math.round(pct)}%`;
  return h('div', { class: 'meter' },
    showLabel && h('div', { class: 'meter-head' }, h('span', null, label), h('span', { class: 'num' }, text)),
    h('div', {
      class: `meter-track meter-track--${color}`, role: 'progressbar', 'aria-label': label,
      'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(pct), 'aria-valuetext': text,
    }, h('div', { class: 'meter-fill', style: { width: `${pct}%` } })));
}

/** One number with its label. @param {{label:string, value:string|number, unit?:string, note?:string|Node, large?:boolean}} o */
export function stat({ label, value, unit, note, large }) {
  return h('div', { class: ['stat', large && 'stat--lg'] }, h('span', { class: 'stat-label' }, label),
    h('span', { class: 'stat-value' }, value ?? '–', unit && h('span', { class: 'stat-unit' }, unit)),
    note && h('span', { class: 'stat-note' }, note));
}
