/** Offer letters: kept as Blobs in IndexedDB, uploaded to Storage when there is a connection. */
import { getDb, currentUserId } from './local.js';
import { emitChange } from './bus.js';
import { client } from './remote.js';
import { classifyError, readableError, stopFor } from './errors.js';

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
  await getDb().blobs.put({ path, offer_id: offerId, blob, status: 'pending', error: null });
  emitChange(['outbox']);
  return { path };
}

/** @param {{ db: object }} ctx */
export async function uploadFiles(ctx) {
  for (const file of await ctx.db.blobs.where('status').equals('pending').toArray()) await upload(ctx.db, file);
}

async function upload(db, { path, blob }) {
  const { error } = await client().storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: blob.type });
  if (!error) {
    await db.blobs.update(path, { status: 'done', error: null });
  } else {
    // Storage puts the real status in statusCode and answers 400 for most refusals.
    const status = Number(error.statusCode) || error.status;
    const kind = classifyError(error, status);
    if (kind !== 'permanent') throw stopFor(kind, error, status);
    await db.blobs.update(path, { status: 'failed', error: `The offer letter could not be uploaded: ${readableError(error)}` });
  }
  emitChange(['outbox']);
}

/** A URL to show the letter: the local copy, or a 10-minute signed link; null when neither is reachable. */
export async function offerFileUrl(path) {
  if (!path) return null;
  const local = await getDb().blobs.get(path);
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
  if (file && file.status !== 'done') {
    await upload(db, file);
    const { error } = await db.blobs.get(path);
    if (error) throw new Error(error);
  }
  const { data, error } = await client().functions.invoke('extract-offer', { body: { offer_id: offerId, path } });
  if (!error) return data;
  const detail = await error.context?.json?.().catch(() => null);
  throw new Error(detail?.error?.message ?? 'AI extraction is unavailable right now. Fill in the fields yourself.');
}
