import { svg } from '../dom.js';

/** 24-unit line icons. Each entry is a list of path data. */
const PATHS = {
  today: ['M4.5 17.5a9 9 0 1 1 15 0', 'M12 13l4-4.5', 'M12 13h.01'],
  career: ['M4 8.5h16v10.5H4z', 'M9 8.5V5.5h6v3', 'M4 13h16', 'M12 12v2'],
  train: ['M3 12h4l2.5-6 4.5 12 2.5-6H21'],
  half: ['M14.5 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3', 'M7 10.5l3.5-3 3.5 1.5-2.5 5 3.5 2.5-1 5', 'M14 9l2 2.5h3', 'M10.5 15l-1.5 3H5'],
  ebc: ['M2.5 19.5L9.5 6l4 7.5 2-3.5 6 9.5z', 'M7.3 10.3l2.2 1.7 1.9-1.6'],
  fitness: ['M7 7v10', 'M17 7v10', 'M4 9.5v5', 'M20 9.5v5', 'M7 12h10'],
  mind: ['M12 20c-5 0-8.5-2.5-9-7 3.5 0 6 1 9 7 3-6 5.5-7 9-7-.5 4.5-4 7-9 7', 'M12 17c-3.5-4-3.5-8.5 0-13 3.5 4.5 3.5 9 0 13'],
  more: ['M5 7h14', 'M5 12h14', 'M5 17h14'],
  bike: ['M6 18.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7', 'M18 18.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7', 'M6 15l3.5-7h6L18 15', 'M9.5 8l3 7L15.5 8', 'M6 15h6.5', 'M8 6h3', 'M15.5 8L15 5.5h2.5'],
  money: ['M3.5 6.5h17v11h-17z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5', 'M6.5 12h.01', 'M17.5 12h.01'],
  diet: ['M4 11.5h16a8 8 0 0 1-5 7.5H9a8 8 0 0 1-5-7.5', 'M9 8c0-1.5 1.5-1.5 1.5-3', 'M13.5 8c0-1.5 1.5-1.5 1.5-3'],
  habits: ['M4 6.5l1.5 1.5L8.5 5', 'M4 16.5l1.5 1.5 3-3', 'M12 7h8', 'M12 17h8'],
  review: ['M5 4.5h14v15H5z', 'M8.5 15.5v-3', 'M12 15.5v-7', 'M15.5 15.5v-5'],
  settings: ['M4 7h9', 'M17 7h3', 'M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4', 'M4 17h3', 'M11 17h9', 'M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4'],
  offer: ['M6 3.5h8l4 4v13H6z', 'M14 3.5v4h4', 'M9 14l2 2 4-4.5'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  edit: ['M4.5 19.5l1-4L16 5l3 3L8.5 18.5z', 'M14 7l3 3'],
  trash: ['M5 7h14', 'M9.5 7V4.5h5V7', 'M7 7l1 12.5h8L17 7'],
  lock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  unlock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2'],
  upload: ['M12 15V4.5', 'M8 8.5l4-4 4 4', 'M4.5 15v4.5h15V15'],
  download: ['M12 4.5V15', 'M8 11l4 4 4-4', 'M4.5 15v4.5h15V15'],
  calendar: ['M4.5 6h15v13.5h-15z', 'M4.5 10h15', 'M8.5 3.5V7', 'M15.5 3.5V7'],
  clock: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16', 'M12 8v4.5l3 1.5'],
  water: ['M12 3.5c4 4.5 6 7.5 6 10.5a6 6 0 0 1-12 0c0-3 2-6 6-10.5'],
  flame: ['M12 3c.5 4 5.5 5.5 5.5 11a5.5 5.5 0 0 1-11 0c0-2.5 1.5-4 2.5-5 .3 1.5 1 2.2 1.8 2.5C10.5 8 10.5 5.5 12 3'],
  sun: ['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M12 3v2', 'M12 19v2', 'M3 12h2', 'M19 12h2', 'M5.6 5.6L7 7', 'M17 17l1.4 1.4', 'M18.4 5.6L17 7', 'M7 17l-1.4 1.4'],
  moon: ['M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10'],
  sleep: ['M3.5 18.5v-12', 'M3.5 15.5h17v3', 'M20.5 15.5v-3a3 3 0 0 0-3-3H10v6', 'M6.5 12.5h.01'],
  protein: ['M12 20.5a6 6 0 0 1-6-6c0-4.5 3-11 6-11s6 6.5 6 11a6 6 0 0 1-6 6', 'M9 15a3 3 0 0 0 2.5 2.5'],
  wallet: ['M4 7h15v12H4z', 'M4 7l11-3v3', 'M19 11h-4a2 2 0 0 0 0 4h4'],
  journal: ['M6 4h12v16H6z', 'M9 4v16', 'M12 8.5h3', 'M12 12h3'],
  code: ['M8.5 7.5L4 12l4.5 4.5', 'M15.5 7.5L20 12l-4.5 4.5'],
  send: ['M20 4L3.5 10.5l6.5 3 3 6.5z', 'M20 4L10 13.5'],
  link: ['M10 14l4-4', 'M8.5 11.5L6 14a3 3 0 0 0 4 4l2.5-2.5', 'M15.5 12.5L18 10a3 3 0 0 0-4-4l-2.5 2.5'],
  external: ['M9 6H5v13h13v-4', 'M13 5h6v6', 'M19 5l-8 8'],
  star: ['M12 4l2.4 5.1 5.6.7-4.1 3.8 1.1 5.5L12 16.4 7 19.1l1.1-5.5L4 9.8l5.6-.7z'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13', 'M15.5 15.5L20 20'],
  repeat: ['M4 11V9.5A3 3 0 0 1 7 6.5h12', 'M16 3.5l3 3-3 3', 'M20 13v1.5a3 3 0 0 1-3 3H5', 'M8 20.5l-3-3 3-3'],
  sync: ['M19 9a7.5 7.5 0 0 0-13.5-1.5', 'M5 4v4h4', 'M5 15a7.5 7.5 0 0 0 13.5 1.5', 'M19 20v-4h-4'],
  alert: ['M12 4.5L3 19.5h18z', 'M12 10v4.5', 'M12 17h.01'],
  info: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16', 'M12 11.5V16', 'M12 8.5h.01'],
  person: ['M12 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7', 'M5 20c.5-4 3-6 7-6s6.5 2 7 6'],
  up: ['M12 19V5.5', 'M6 11l6-6 6 6'],
  down: ['M12 5v13.5', 'M6 13l6 6 6-6'],
  left: ['M14.5 6L8.5 12l6 6'],
  right: ['M9.5 6l6 6-6 6'],
  flag: ['M6 20.5V4', 'M6 5h12l-2.5 4L18 13H6'],
  dot: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6'],
};

/** Names accepted by icon(), for pickers such as the habit form. */
export const ICON_NAMES = Object.keys(PATHS);

/**
 * Inline SVG icon, hidden from assistive tech: the control around it carries the name.
 * An unknown name draws a dot.
 * @param {string} name @param {number} [size] px
 */
export function icon(name, size = 22) {
  return svg('svg', {
    class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false',
  }, (PATHS[name] ?? PATHS.dot).map((d) => svg('path', { d })));
}

/** The app mark: an open gauge with its needle. */
export function brandMark(size = 24) {
  return svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', 'stroke-width': 2.4, 'aria-hidden': 'true' },
    svg('path', { d: 'M5.3 18.7a9.5 9.5 0 1 1 13.4 0', stroke: 'var(--sealed)' }),
    svg('path', { d: 'M5.3 18.7a9.5 9.5 0 0 1 6.7-16.2', stroke: 'var(--cyan)' }),
    svg('path', { d: 'M8.5 17L12 7.5 15.5 17', stroke: 'var(--text-1)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
}
