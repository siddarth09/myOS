/**
 * The only place that loads third-party code. Versions are pinned; see CLAUDE.md §2
 * before changing one. Heavy libraries load on first use.
 */
const CDN = 'https://cdn.jsdelivr.net/npm/';

export { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
export { Dexie } from 'https://cdn.jsdelivr.net/npm/dexie@4.4.7/dist/dexie.min.mjs';

const PDFJS = `${CDN}pdfjs-dist@6.5.438/build/`;
let pdfjsPromise;

/** @returns {Promise<any>} the pdf.js module with its worker configured */
export function loadPdfjs() {
  pdfjsPromise ??= import(`${PDFJS}pdf.min.mjs`).then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`;
    return pdfjs;
  }).catch((err) => {
    pdfjsPromise = undefined;
    throw err;
  });
  return pdfjsPromise;
}
