/** Turning an offer letter into suggested fields: file checks, PDF text, AI, and the fallbacks between them. */
import { parseOffer } from '../../core/offer-parse.js';
import { isValidIso } from '../../util/dates.js';

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PAGES = 20;
export const ACCEPT = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg';
export const FIELDS = ['company', 'role', 'start_date', 'salary_amount', 'salary_period', 'currency'];
const NONE = { value: null, confidence: 0 };

/**
 * Check a file by its contents, since names and types from Android pickers can be missing or wrong.
 * @param {File} file @returns {Promise<'pdf'|'image'>} throws a message to show
 */
export async function checkFile(file) {
  if (!file.size) throw new Error('That file is empty. Choose the letter again.');
  if (file.size > MAX_BYTES) throw new Error(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is 15 MB.`);
  let head;
  try {
    head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  } catch {
    throw new Error('That file could not be opened. If it is in a cloud folder, download it to this device first.');
  }
  const starts = (...bytes) => bytes.every((b, i) => head[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47) || starts(0xff, 0xd8, 0xff)) return 'image';
  if (new TextDecoder('latin1').decode(head).includes('%PDF-')) return 'pdf';
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return 'pdf'; // damaged: reading it says so
  throw new Error('That is not a PDF, PNG or JPG. Export the letter as a PDF and try again.');
}

/**
 * Text of one page in reading order. PDF items come in drawing order, often with a table's labels
 * apart from its values, so they are put back on shared lines by position.
 * @param {{ str: string, transform: number[], width: number, height: number }[]} items
 */
export function textFromItems(items) {
  const lines = [];
  for (const { str, transform, width, height } of items) {
    if (!str?.trim()) continue;
    const [x, y] = [transform[4], transform[5]];
    const size = height || Math.hypot(transform[2], transform[3]) || 10;
    let line = lines.find((l) => Math.abs(l.y - y) < Math.min(l.size, size) * 0.5);
    if (!line) lines.push(line = { y, size, parts: [] });
    line.parts.push({ str, x, end: x + (width || 0), size });
  }
  lines.sort((a, b) => b.y - a.y);
  return lines.map(({ y, size, parts }, i) => {
    parts.sort((a, b) => a.x - b.x);
    let text = '';
    let end = null;
    for (const p of parts) {
      if (end !== null && p.x - end > p.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(p.str)) text += ' ';
      text += p.str;
      end = p.end;
    }
    const gap = i > 0 && lines[i - 1].y - y > size * 1.9;
    return `${gap ? '\n' : ''}${text.trim()}`;
  }).join('\n');
}

class ReadError extends Error {}

async function pdfText(file) {
  let pdfjs;
  try {
    pdfjs = await (await import('../../vendor.js')).loadPdfjs();
  } catch {
    throw new ReadError(navigator.onLine
      ? 'The PDF reader did not load, so the letter was not read. It is still attached.'
      : 'Reading a PDF needs a connection the first time. The letter is saved on this device and uploads later.');
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      pages.push(textFromItems((await page.getTextContent()).items));
    }
    return pages.join('\n\n');
  } catch (err) {
    if (err?.name === 'PasswordException') throw new ReadError('This PDF is locked with a password, so it was not read.');
    throw new ReadError('This PDF looks damaged and could not be read.');
  } finally {
    task.destroy().catch(() => {});
  }
}

const usable = (fields) => FIELDS.some((f) => f !== 'currency' && fields[f].value !== null);

/** Anything the form cannot hold is dropped. */
function tidy(fields) {
  const out = {};
  for (const name of FIELDS) {
    const { value = null, confidence = 0 } = fields[name] ?? NONE;
    const fits = {
      start_date: () => isValidIso(value), salary_amount: () => Number(value) > 0,
      salary_period: () => ['year', 'month', 'hour'].includes(value), currency: () => /^[A-Z]{3}$/.test(value ?? ''),
    }[name] ?? (() => typeof value === 'string' && value.trim() !== '');
    out[name] = value !== null && fits() ? { value: name === 'salary_amount' ? Number(value) : value, confidence: Number(confidence) || 0 } : { ...NONE };
  }
  return out;
}

const fromAi = (r) => tidy(Object.fromEntries(FIELDS.map((f) => [f, { value: r?.[f] ?? null, confidence: r?.confidence?.[f] ?? 0 }])));

function fromText(text, knownCompanies) {
  const r = parseOffer(text, { knownCompanies });
  return tidy({ company: r.company, role: r.role, start_date: r.startDate, salary_amount: r.salaryAmount, salary_period: r.salaryPeriod, currency: r.currency });
}

/**
 * Read a letter. Never throws: when nothing can be read it returns the reason and empty fields.
 * @param {{ repo: object, file: Blob, kind: 'pdf'|'image', offerId: string, path: string|null, ai: boolean, knownCompanies: string[], onStep: (text: string) => void }} o
 * @returns {Promise<{ method: 'ai'|'pdfjs-heuristic'|'manual', fields: object|null, notice: string|null, retry: boolean }>}
 */
export async function readLetter({ repo, file, kind, offerId, path, ai, knownCompanies, onStep }) {
  let aiProblem = null;
  if (ai && path) {
    if (navigator.onLine) {
      onStep('Uploading the letter and reading it with AI. This can take a minute.');
      try {
        const fields = fromAi(await repo.extractOfferAI(offerId, path));
        if (usable(fields)) return { method: 'ai', fields, notice: null, retry: false };
        aiProblem = 'AI found no offer details in this file.';
      } catch (err) {
        aiProblem = err.message;
      }
    } else aiProblem = 'You are offline, so AI did not read this letter.';
  }
  const manual = (notice, retry = false) => ({ method: 'manual', fields: null, notice, retry });
  if (kind === 'image') {
    return manual(aiProblem ?? 'Pictures are not read automatically. Copy the details from the letter below, or turn on AI extraction in Settings.', Boolean(aiProblem));
  }
  onStep('Reading the letter on this device.');
  try {
    const text = await pdfText(file);
    if (!text.trim()) return manual('This PDF is a scan with no text in it, so there was nothing to read. Copy the details from the letter.');
    const fields = fromText(text, knownCompanies);
    if (!usable(fields)) return manual('No offer details were recognised in this file. Check that it is the right letter, then fill them in.');
    return { method: 'pdfjs-heuristic', fields, notice: aiProblem && `${aiProblem} The letter was read on this device instead.`, retry: false };
  } catch (err) {
    if (!(err instanceof ReadError)) console.error('Reading the letter failed', err);
    return manual(err instanceof ReadError ? err.message : 'The letter could not be read.', !navigator.onLine);
  }
}
