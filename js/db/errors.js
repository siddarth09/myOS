/** Errors the UI may show as they are. */
export class GateError extends Error {
  constructor(message = 'This goal is sealed. It unlocks with your offer.') {
    super(message);
    this.name = 'GateError';
    this.code = 'GATE_SEALED';
  }
}

export class DietError extends Error {
  constructor(matches) {
    super(`Not on your diet: ${matches.join(', ')}. Quick meals can only hold food you eat.`);
    this.name = 'DietError';
    this.code = 'DIET_FORBIDDEN';
    this.matches = matches;
  }
}

/**
 * Thrown inside the sync engine to end a cycle; the queue is untouched.
 * offline: no answer. server: it answered, but could not help. auth: it no longer accepts the session.
 */
export class SyncStop extends Error {
  /** @param {'offline'|'server'|'auth'} kind @param {string} message */
  constructor(kind, message) {
    super(message);
    this.name = 'SyncStop';
    this.kind = kind;
  }
}

/** The SyncStop for a failed request that is not this data's fault. */
export function stopFor(kind, error, status) {
  return new SyncStop(kind === 'auth' ? 'auth' : status ? 'server' : 'offline', OLD_SCHEMA.includes(error.code) ? readableError(error) : error.message);
}

/** The database lacks a table, column or function this version of the app uses. */
const OLD_SCHEMA = ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'];

/** A browser's "disk full" in words; any other error comes back unchanged. */
export function storageError(err) {
  const full = [err, err?.inner, err?.cause].some((e) => e?.name === 'QuotaExceededError');
  return full ? new Error('This device is out of storage, so nothing was saved. Free some space and try again.', { cause: err }) : err;
}

/**
 * What to do about a failed request.
 * transient: try again later. auth: the session is no longer accepted. permanent: this data will never be accepted.
 * @param {{ code?: string, message?: string } | null} error @param {number} [status]
 * @returns {'transient'|'auth'|'permanent'}
 */
export function classifyError(error, status) {
  const code = String(error?.code ?? '');
  if (status === 401 || code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return 'auth';
  // Nothing is wrong with the data, so keep it queued until the migrations are applied.
  if (OLD_SCHEMA.includes(code)) return 'transient';
  if (!status || status === 408 || status === 425 || status === 429 || status >= 500) return 'transient';
  return 'permanent';
}

/** A server error in words Sid can act on. */
export function readableError(error) {
  const message = error?.message || 'The server refused this change.';
  if (OLD_SCHEMA.includes(error?.code)) return `Your database is older than the app. Run "supabase db push --remote", then sync again. (${message})`;
  switch (error?.code) {
    case '23503': return 'It refers to something that is not on the server. Fix or retry the related item first.';
    case '23505': return 'The same entry already exists on the server.';
    case '23502': return `A required value is missing. (${message})`;
    case '23514': return `A value is outside the allowed range. (${message})`;
    case '42501': return 'This account is not allowed to change that entry.';
    default: return message;
  }
}

/** Exponential backoff with jitter: about 2 s, 4 s, 8 s … capped at 5 minutes. */
export const backoffMs = (attempt, random = Math.random) => Math.min(300000, 2000 * 2 ** attempt) * (0.75 + random() * 0.5);
