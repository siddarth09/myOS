/**
 * DOM helpers. Text always lands as text nodes, so user content is never parsed as HTML.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * May this go in an href or src? Judged by how the browser parses it, so "java\nscript:" does not slip through.
 * @param {string} value @param {string} [base]
 */
export function isSafeUrl(value, base = globalThis.location?.href) {
  try {
    const { protocol, pathname } = new URL(value, base);
    return ['http:', 'https:', 'mailto:', 'blob:'].includes(protocol) || (protocol === 'data:' && /^image\/(png|jpeg|webp|gif)[;,]/i.test(pathname));
  } catch {
    return false;
  }
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

function applyProps(el, props, isSvg) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.setAttribute('class', Array.isArray(value) ? value.filter(Boolean).join(' ') : value);
    else if (key === 'dataset') {
      for (const [k, v] of Object.entries(value)) if (v !== null && v !== undefined) el.dataset[k] = v;
    } else if (key === 'on') {
      for (const [type, fn] of Object.entries(value)) if (fn) el.addEventListener(type, fn);
    } else if (key === 'style' && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (v === null || v === undefined) continue;
        if (k.startsWith('--')) el.style.setProperty(k, v);
        else el.style[k] = v;
      }
    } else if (key.startsWith('on') || key === 'innerHTML' || key === 'outerHTML' || key === 'srcdoc') {
      throw new TypeError(`h(): "${key}" is not allowed; use { on: { event: fn } } or children`);
    } else if ((key === 'href' || key === 'src') && !isSafeUrl(String(value))) {
      continue; // a pasted link must not run script
    } else if (!isSvg && ['value', 'checked', 'selected', 'disabled', 'open'].includes(key) && key in el) {
      el[key] = value;
      if (key !== 'value') el.toggleAttribute(key, Boolean(value));
    } else el.setAttribute(key, value === true ? '' : value);
  }
}

/**
 * Create an HTML element.
 * @param {string} tag
 * @param {object|null} [props] class (string or array), dataset, on: {click}, style object, plus any attribute
 * @param {...any} children nodes, strings, numbers, nested arrays; null and booleans are skipped
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  // Options must exist before a select's value is set.
  append(el, children);
  applyProps(el, props, false);
  return el;
}

/** Same as h() for SVG elements. @returns {SVGElement} */
export function svg(tag, props, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  applyProps(el, props, true);
  append(el, children);
  return el;
}

/** Remove all children. */
export function clear(el) {
  el.replaceChildren();
  return el;
}

/** Replace an element's children. */
export function mount(el, ...children) {
  clear(el);
  append(el, children);
  return el;
}

let uid = 0;
/** A page-unique id, for aria references and SVG masks. */
export const nextId = (prefix = 'u') => `${prefix}-${++uid}`;

const normalizeOption = (o) => (o !== null && typeof o === 'object' ? o : { value: o, label: o });

/**
 * A labelled form control.
 * @param {object} spec
 * @param {string} spec.label
 * @param {string} spec.name
 * @param {'text'|'number'|'date'|'time'|'select'|'textarea'|'checkbox'|'url'|'email'|'file'} [spec.type]
 * @param {Array<string|{value:any,label:string}>} [spec.options] select options; include { value: '', label: 'None' } for an empty choice
 * @param {string} [spec.suffix] unit shown inside the control, e.g. "km"
 * @returns {HTMLLabelElement} the control is label.control
 */
export function field(spec) {
  const { label, name, type = 'text', value, required, options = [], hint, inputmode, min, max, step, placeholder, rows = 3,
    suffix, autocomplete = 'off', maxlength, accept, disabled, autofocus, on } = spec;
  const hintId = hint ? nextId('hint') : null;
  const common = { name, required, disabled, 'aria-describedby': hintId, autofocus };
  const marker = required ? null : h('span', { class: 'field-optional' }, ' (optional)');
  let control;

  if (type === 'checkbox') {
    control = h('input', { ...common, type: 'checkbox', checked: Boolean(value) });
    return h('label', { class: 'field field--check' }, control,
      h('span', null, h('span', { class: 'field-label' }, label), hint && h('span', { class: 'field-hint', id: hintId }, hint)));
  }
  if (type === 'select') {
    control = h('select', { ...common, class: 'input' },
      options.map(normalizeOption).map((o) => h('option', { value: String(o.value ?? ''), disabled: o.disabled }, o.label)));
    if (value !== undefined && value !== null) control.value = String(value);
  } else if (type === 'textarea') {
    control = h('textarea', { ...common, class: 'input', rows, placeholder, maxlength });
    control.value = value ?? '';
  } else {
    control = h('input', {
      ...common, on, class: 'input', type, min, max, placeholder, autocomplete, maxlength, accept,
      step: step ?? (type === 'number' ? 'any' : null),
      inputmode: inputmode ?? (type === 'number' ? 'decimal' : null),
    });
    if (type !== 'file') control.value = value ?? '';
  }
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label, type === 'select' ? null : marker),
    suffix ? h('span', { class: 'input-wrap' }, control, h('span', { class: 'input-suffix', 'aria-hidden': 'true' }, suffix)) : control,
    hint && h('span', { class: 'field-hint', id: hintId }, hint));
}

/**
 * Read a form: number inputs become numbers, '' becomes null, checkboxes become booleans.
 * @param {HTMLFormElement} form
 * @returns {Record<string, any>}
 */
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; else out[el.name] ??= null; }
    else if (el.type === 'file') out[el.name] = el.files[0] ?? null;
    else {
      const raw = el.value.trim();
      if (raw === '') out[el.name] = null;
      else out[el.name] = el.type === 'number' || el.type === 'range' ? Number(raw) : raw;
    }
  }
  return out;
}

/** True when the user asked the system for less motion. */
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
