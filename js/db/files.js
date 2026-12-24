/** Offer letters: kept as Blobs in IndexedDB, uploaded to Storage when there is a connection. */
import { getDb, currentUserId } from './local.js';
import { emitChange } from './bus.js';
import { client } from './remote.js';
import { classifyError, readableError, stopFor, storageError } from './errors.js';

const BUCKET = 'offer-letters';
const MAX_BYTES = 15 * 1024 * 1024;
const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/** Storage keys allow a limited character set; keep the name recognisable. */
export function safeFileName(name) {
  const clean = name.normalize('NFKD').replace(/[^\w.\- ()]+/g, '').replace(/\s+/g, ' ').replace(/^\.+/, '').trim();
  return clean.slice(-120) || 'offer-letter';
}

/**
 * Keep a letter on this device and queue its upload.
 * @param {string} offerId @param {File} file @returns {Promise<{ path: string }>}
 */
export async function saveOfferFile(offerId, file) {
  if (file.size > MAX_BYTES) throw new Error('That file is larger than 15 MB. Choose a smaller one.');
  if (!file.size) throw new Error('That file is empty.');
  // Some Android pickers give no type, so fall back to the extension.
  const type = Object.values(TYPES).includes(file.type) ? file.type : TYPES[file.name?.split('.').pop().toLowerCase()];
  if (!type) throw new Error('Offer letters can be PDF, PNG, or JPG.');
  const path = `${currentUserId()}/${offerId}/${safeFileName(file.name ?? '')}`;
  // Copy the bytes: a picked File can become unreadable once the original moves.
  const blob = new Blob([await file.arrayBuffer()], { type });
  await getDb().blobs.put({ path, offer_id: offerId, blob, status: 'pending', error: null }).catch((err) => { throw storageError(err); });
  emitChange(['outbox']);
  return { path };
}

/**
 * Delete a letter that was replaced or never confirmed, here and in Storage. Queued when offline.
 * A letter that belongs to an offer that was ever confirmed is kept.
 * @param {string|null} path @returns {Promise<boolean>} whether it will be deleted
 */
export async function discardOfferFile(path) {
  const db = getDb();
  if (!path?.startsWith(`${currentUserId()}/`)) return false;
  const discarded = await db.transaction('rw', db.offers, db.blobs, async () => {
    if (await isKept(db, path)) return false;
    // Queued even when the upload has not finished: it may be on its way.
    await db.blobs.put({ path, offer_id: path.split('/')[1], blob: null, status: 'delete', error: null });
    return true;
  });
  if (discarded) emitChange(['outbox']);
  return discarded;
}

const isKept = async (db, path) => (await db.offers.toArray()).some((o) => o.letter_path === path && o.confirmed_at);

async function removeFile(db, { path }) {
  if (await isKept(db, path)) { // confirmed on another device since
    await db.blobs.delete(path);
    return;
  }
  const { error } = await client().storage.from(BUCKET).remove([path]);
  if (error) {
    const status = Number(error.statusCode) || error.status;
    const kind = classifyError(error, status);
    if (kind !== 'permanent') throw stopFor(kind, error, status);
  }
  await db.transaction('rw', db.blobs, async () => {
    if ((await db.blobs.get(path))?.status !== 'delete') return; // the same file was added again meanwhile
    if (error) await db.blobs.update(path, { status: 'delete_failed', error: `The old offer letter could not be deleted: ${readableError(error)}` });
    else await db.blobs.delete(path);
  });
  emitChange(['outbox']);
}

/** Send waiting letters, then delete the ones that were replaced. @param {{ db: object }} ctx */
export async function uploadFiles(ctx) {
  for (const file of await ctx.db.blobs.where('status').equals('pending').toArray()) await upload(ctx.db, file);
  for (const file of await ctx.db.blobs.where('status').equals('delete').toArray()) await removeFile(ctx.db, file);
}

/** Record how an upload ended, unless the letter was discarded while it was on its way. */
const finishUpload = (db, path, patch) => db.blobs.where('path').equals(path).and((f) => !f.status.startsWith('delete')).modify(patch);

async function upload(db, { path, blob }) {
  const { error } = await client().storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: blob.type });
  if (!error) {
    await finishUpload(db, path, { status: 'done', error: null });
  } else {
    // Storage puts the real status in statusCode and answers 400 for most refusals.
    const status = Number(error.statusCode) || error.status;
    const kind = classifyError(error, status);
    if (kind !== 'permanent') throw stopFor(kind, error, status);
    await finishUpload(db, path, { status: 'failed', error: `The offer letter could not be uploaded: ${readableError(error)}` });
  }
  emitChange(['outbox']);
}

/** A URL to show the letter: the local copy, or a 10-minute signed link; null when neither is reachable. */
export async function offerFileUrl(path) {
  if (!path) return null;
  const local = await getDb().blobs.get(path);
  if (local && !local.blob) return null; // discarded
  if (local) return URL.createObjectURL(local.blob);
  if (!navigator.onLine) return null;
  const { data, error } = await client().storage.from(BUCKET).createSignedUrl(path, 600);
  return error ? null : data.signedUrl;
}

/** Run AI extraction on a letter. Throws a readable error when it cannot. */
export async function extractOfferAI(offerId, path) {
  if (!navigator.onLine) throw new Error('AI extraction needs a connection. Fill in the fields yourself, or try again online.');
  const db = getDb();
  const file = await db.blobs.get(path);
  if (file?.blob && file.status !== 'done') {
    await upload(db, file);
    const { error } = await db.blobs.get(path) ?? {};
    if (error) throw new Error(error);
  }
  const { data, error } = await client().functions.invoke('extract-offer', { body: { offer_id: offerId, path } });
  if (!error) return data;
  const detail = await error.context?.json?.().catch(() => null);
  throw new Error(detail?.error?.message ?? 'AI extraction is unavailable right now. Fill in the fields yourself.');
}
