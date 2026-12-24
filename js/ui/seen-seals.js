/**
 * Which goals this device last showed as sealed, so each unlock plays once here: on the offer page,
 * or on Today when the gate was opened somewhere else.
 */
const keyFor = (state) => `athlete-os-sealed-${state.settings?.user_id ?? ''}`;

/** @param {object} state from repo.gateState() @returns {string[]} goal keys */
export function readSeals(state) {
  try { return JSON.parse(localStorage.getItem(keyFor(state))) ?? []; } catch { return []; }
}

/** @param {object} state @param {string[]} keys goals that are sealed now */
export function writeSeals(state, keys) {
  try { localStorage.setItem(keyFor(state), JSON.stringify(keys)); } catch { /* storage is off: no animation next time */ }
}
