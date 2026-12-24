/** Display formatting. Missing or invalid numbers render as an em dash. */
const KM_PER_MI = 1.609344;
const BLANK = '—';

const isNum = (v) => v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v));

/** @param {number} km */
export const kmToMi = (km) => km / KM_PER_MI;
/** @param {number} mi */
export const miToKm = (mi) => mi * KM_PER_MI;

/** Grouped number with at most `digits` decimals. */
export function formatNumber(n, digits = 0) {
  if (!isNum(n)) return BLANK;
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(Number(n));
}

/** '$1,200' for whole amounts, '$12.50' otherwise. */
export function formatMoney(amount, currency = 'USD') {
  if (!isNum(amount)) return BLANK;
  const value = Math.round(Number(amount) * 100) / 100;
  const digits = Number.isInteger(value) ? 0 : 2;
  const opts = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', ...opts }).format(value);
  } catch {
    return `${new Intl.NumberFormat('en-US', opts).format(value)} ${currency}`; // not an ISO currency code
  }
}

/** Seconds → '1:52:30' or '52:30'. */
export function formatDuration(s) {
  if (!isNum(s) || Number(s) < 0) return BLANK;
  const total = Math.round(Number(s));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** '1:52:30' or '52:30' → seconds; null for anything else. Two parts are always minutes:seconds. */
export function parseDuration(text) {
  const match = /^\s*(?:(\d{1,3}):([0-5]?\d)|(\d{1,3})):([0-5]\d)\s*$/.exec(String(text ?? ''));
  if (!match) return null;
  const [, h, m, onlyM, s] = match;
  return Number(h ?? 0) * 3600 + Number(m ?? onlyM) * 60 + Number(s);
}

/** Pace stored per km, shown per km or per mile: '5:30 /km'. */
export function formatPace(sPerKm, units = 'km') {
  if (!isNum(sPerKm) || Number(sPerKm) <= 0) return BLANK;
  const mi = units === 'mi';
  return `${formatDuration(Number(sPerKm) * (mi ? KM_PER_MI : 1))} /${mi ? 'mi' : 'km'}`;
}

/** '12.5 km' or '7.8 mi'. */
export function formatDistance(km, units = 'km') {
  if (!isNum(km)) return BLANK;
  return units === 'mi' ? `${formatNumber(kmToMi(Number(km)), 1)} mi` : `${formatNumber(km, 1)} km`;
}

/** '1 day', '3 days'. @param {number} n @param {string} one @param {string} [many] */
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
