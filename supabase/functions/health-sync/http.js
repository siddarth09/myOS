/** Errors with words for Sid, and requests that time out and retry once. Nothing here logs a header, body or key. */

/** A refusal of the app's own request. */
export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

/**
 * A provider that did not cooperate. needsAction: syncing cannot work again until Sid does something;
 * otherwise the next sync simply tries again.
 */
export class ProviderError extends Error {
  constructor(code, message, { needsAction = false } = {}) {
    super(message);
    Object.assign(this, { code, needsAction });
  }
}

const TIMEOUT_MS = 20_000;
const BUSY = [429, 500, 502, 503, 504];
const wait = (delay) => new Promise((resolve) => { setTimeout(resolve, delay); });

/**
 * @param {string} name the provider, for messages @param {string} url @param {RequestInit} [init]
 * @returns {Promise<{ status: number, ok: boolean, body: any }>} body is null when it was not JSON
 */
export async function request(name, url, init = {}, { retryMs = 1500 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res = null;
    let body = null;
    try {
      res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      body = await res.json().catch(() => null);
    } catch { /* no answer; res stays null */ }
    if (res && !BUSY.includes(res.status)) return { status: res.status, ok: res.ok, body };
    if (attempt === 0) {
      await wait(retryMs * (0.75 + Math.random() / 2));
      continue;
    }
    if (res?.status === 429) throw new ProviderError('busy', `${name} is limiting requests. The next sync picks up where this one stopped.`);
    throw new ProviderError('unavailable', `${name} did not answer. The next sync tries again.`);
  }
}
