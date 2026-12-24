import { h } from '../dom.js';

/** Load css/views/<name>.css once. Resolves when it applies, so a view never flashes unstyled. */
export function viewStyle(name) {
  const href = new URL(`../../../css/views/${name}.css`, import.meta.url).href;
  const present = [...document.querySelectorAll('link[rel="stylesheet"]')].find((l) => l.href === href);
  if (present) return present.sheet ? Promise.resolve() : settled(present);
  const link = h('link', { rel: 'stylesheet', href });
  document.head.append(link);
  return settled(link);
}

// A stylesheet that fails to load leaves a plain but usable page.
const settled = (link) => new Promise((resolve) => {
  link.addEventListener('load', resolve, { once: true });
  link.addEventListener('error', resolve, { once: true });
  setTimeout(resolve, 3000); // it may have failed before anyone listened
});
