/** One sync cycle: check the session → first load and seed (once) → push → upload files → pull. */
import { buildSeed } from '../config.js';
import { getMeta, setMeta } from './local.js';
import { client, freshSession } from './remote.js';
import { TABLES } from './tables.js';
import { SyncStop, classifyError, readableError, stopFor } from './errors.js';
import { pushOutbox } from './push.js';
import { pullTables } from './pull.js';
import { uploadFiles } from './files.js';
import { today } from './clock.js';

/** @param {{ userId: string, db: object, stopped: boolean }} c @param {Set<string>} pulling */
export async function runCycle(c, pulling) {
  await checkSession(c);
  try {
    await transfer(c, pulling);
  } catch (err) {
    if (!(err instanceof SyncStop) || err.kind !== 'auth') throw err;
    // The token may have expired mid-cycle. One refresh, then give up.
    const { error } = await client().auth.refreshSession();
    if (error) throw authStop(error);
    await transfer(c, pulling);
  }
}

async function checkSession(c) {
  const { session, error } = await freshSession();
  if (!session) throw authStop(error);
  if (session.user.id !== c.userId) throw new SyncStop('auth', 'Another account is signed in on this browser. Reload the app.');
}

function authStop(error) {
  if (error?.name === 'AuthRetryableFetchError') return new SyncStop('offline', 'Could not reach the server.');
  return new SyncStop('auth', 'Your sign-in has expired. Sign in again to sync. Your changes are saved on this device.');
}

async function transfer(c, pulling) {
  if (!(await getMeta(c.db, 'loaded'))) await firstLoad(c);
  const changed = await pushOutbox(c);
  await uploadFiles(c);
  await pullTables(c, new Set([...pulling, ...changed]));
}

/** Everything the server has, then the starting data if this account has never been set up. */
async function firstLoad(c) {
  await pullTables(c, TABLES);
  if (!(await c.db.settings.count())) {
    const { error, status } = await client().rpc('seed_user', { p_seed: buildSeed(c.userId, today()) });
    if (error) {
      throw stopFor(classifyError(error, status), { message: `Could not set up your account: ${readableError(error)}` }, status);
    }
    await pullTables(c, TABLES);
  }
  await setMeta(c.db, 'loaded', true);
}
