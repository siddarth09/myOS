/** "These tables changed" events, within this tab and across tabs. */
const listeners = new Set();
let channel = null;

/** Join the channel shared by this user's tabs. @param {string} userId */
export function openChannel(userId) {
  closeChannel();
  if (typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel(`athlete-os-${userId}`);
  channel.onmessage = ({ data }) => deliver(data.tables, true);
}

export function closeChannel() {
  channel?.close();
  channel = null;
}

function deliver(tables, remote) {
  for (const listener of [...listeners]) {
    try {
      listener(tables, remote);
    } catch (err) {
      console.error('A data listener failed', err);
    }
  }
}

/** Announce changed tables. 'outbox' is the pseudo-table for the sync queue. @param {Iterable<string>} tables */
export function emitChange(tables) {
  const list = [...new Set(tables)];
  if (!list.length) return;
  deliver(list, false);
  channel?.postMessage({ tables: list });
}

/** Every change, not debounced. @param {(tables: string[], fromOtherTab: boolean) => void} cb */
export function onChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * Debounced change notice for a set of tables.
 * @param {string[]} tables @param {() => void} cb @returns {() => void} unsubscribe
 */
export function subscribe(tables, cb, delayMs = 60) {
  const wanted = new Set(tables);
  let timer = null;
  const off = onChange((changed) => {
    if (!changed.some((t) => wanted.has(t))) return;
    clearTimeout(timer);
    timer = setTimeout(cb, delayMs);
  });
  return () => {
    clearTimeout(timer);
    off();
  };
}
