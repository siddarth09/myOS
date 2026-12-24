/** Finds the base salary among every amount in an offer letter: bonuses, equity and benefits are amounts too. */

const NUMBER = '\\d{1,3}(?:\\.\\d{3})+(?![\\d,])|\\d[\\d,]*(?:\\.\\d+)?';
const CODES = 'USD|GBP|EUR|INR|CAD|AUD|CHF|SGD';
const AMOUNT = new RegExp(
  `(?:\\b(${CODES}|US|CA|C|A|Rs\\.?) ?)?([$£€₹])?(?<![\\d.,])(${NUMBER}) ?(k\\b|lakhs?\\b|lacs?\\b|LPA\\b|million\\b|M\\b)?(?: ?(${CODES}|dollars|pounds|euros|rupees)\\b)?`, 'gi');
const SYMBOLS = { $: 'USD', '£': 'GBP', '€': 'EUR', '₹': 'INR' };
const NAMES = { US: 'USD', CA: 'CAD', C: 'CAD', A: 'AUD', RS: 'INR', 'RS.': 'INR', DOLLARS: 'USD', POUNDS: 'GBP', EUROS: 'EUR', RUPEES: 'INR' };

const BASE = /(?:annual|annualized|yearly|monthly|hourly|starting|gross|base|basic)(?: \w+)? (?:salary|pay|rate|wage|compensation)|\bsalary\b|\bbase\b|\bbasic\b|rate of pay|hourly rate|\bwages?\b|\bannuali[sz]ed\b/gi;
const WEAK_BASE = /compensation|\bpaid\b|\bpay\b|\bearn\b|\bCTC\b|remuneration|package/gi;
const NOT_BASE = /bonus|sign(?:ing)?-?(?: |-)?on\b|signing|equity|\bRSUs?\b|restricted stock|\bstock\b|\bshares?\b|options?\b|relocation|stipend|allowance|reimburs\w*|insurance|401\(?k\)?|pension|benefits?\b|severance|incentive|commission|grant|valued at|instal+ments?|per pay period|deduct\w*|total (?:target |annual )?(?:compensation|cash)|OTE\b|budget|up to/gi;
const NOT_BASE_AFTER = /^,? ?(?:\(?(?:gross|USD)\)? )?(?:(?:one-time|annual|target|cash|performance) )*(?:sign|bonus|relocation|in (?:equity|RSUs?|stock|restricted)|of (?:equity|RSUs?|stock|restricted)|worth of|equity|stipend|allowance|per pay period|semi-?monthly|bi-?weekly|every two weeks|life)/i;

const PERIODS = [
  ['year', /per (?:year|annum)|(?:\/|\ba |each |every ) ?(?:year|yr|annum)\b|\bannual(?:ly|ized|ised)?\b|\byearly\b|\bp\.?a\b|\bLPA\b|\bCTC\b/i],
  ['hour', /(?:per|an|each|\/) ?(?:hour|hr)\b|\bhourly\b/i],
  ['month', /(?:per|each|every|\/|\ba) ?(?:month|mo)\b|(?<!semi-?|bi-?|semi |bi )\bmonthly\b|\bp\.?m\b/i],
];
const PER_CHEQUE = /\b(?:bi-?weekly|semi-?monthly|weekly|fortnightly)\b/i;
/** How the salary is paid out says nothing about what period it is quoted for. */
const PAYOUT = /(?:paid|payable|payments?|instal+ments?|disbursed)[^.;$£€₹]{0,40}?(?:semi-?|bi-?)?(?:month(?:ly)?|weekly)\b/gi;

const last = (text, pattern) => [...text.matchAll(pattern)].at(-1)?.index ?? -1;

function toNumber(digits, scale = '') {
  const plain = /^\d{1,3}(?:\.\d{3})+$/.test(digits) ? digits.replaceAll('.', '') : digits.replaceAll(',', '');
  const factor = { k: 1e3, m: 1e6, million: 1e6 }[scale.toLowerCase()] ?? (/^l/i.test(scale) ? 1e5 : 1);
  return Math.round(Number(plain) * factor * 100) / 100;
}

function periodNear(before, after) {
  const nearest = after.replace(PAYOUT, ' ');
  const hits = PERIODS.map(([name, pattern]) => [name, nearest.search(pattern)]).filter(([, i]) => i >= 0)
    .sort((a, b) => a[1] - b[1]);
  if (hits.length) return hits[0][0];
  const earlier = before.replace(PAYOUT, ' ');
  return PERIODS.map(([name, pattern]) => [name, last(earlier, new RegExp(pattern.source, 'gi'))])
    .filter(([, i]) => i >= 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function readCandidates(text) {
  const matches = [...text.matchAll(AMOUNT)].filter((m) => m[1] || m[2] || m[5] || /^(?:LPA|lakh|lac)/i.test(m[4] ?? ''));
  return matches.map((m, i) => {
    const [whole, prefix, symbol, digits, scale, suffix] = m;
    const end = m.index + whole.length;
    const previousEnd = i ? matches[i - 1].index + matches[i - 1][0].length : 0;
    const before = text.slice(Math.max(previousEnd, m.index - 110), m.index).split(/[.;!?] (?=[A-Z])/).at(-1);
    const after = text.slice(end, Math.min(matches[i + 1]?.index ?? Infinity, end + 60)).split(/[.;!?](?: |$)/)[0];
    const code = (suffix ?? prefix)?.toUpperCase();
    const named = code && (NAMES[code] ?? code);
    const currency = named ?? SYMBOLS[symbol] ?? 'INR'; // only lakh and LPA reach the fallback

    const base = last(before, BASE);
    const other = last(before, NOT_BASE);
    let score;
    if (NOT_BASE_AFTER.test(after)) score = -1;
    else if (other > base) score = -1;
    else if (base >= 0) score = 3;
    else if (/^,? ?(?:(?:\w+ )?(?:base|salary)|(?:on an? )?annuali[sz]ed)\b/i.test(after)) score = 3;
    else if (last(before, WEAK_BASE) >= 0) score = 2;
    else score = 0;
    const period = periodNear(before, `${scale ?? ''} ${after}`);
    if (score === 0 && period) score = 1;
    const value = toNumber(digits, scale);
    // $5,576.92 bi-weekly has no annual, monthly or hourly reading, so it is not offered as one.
    const own = after.replace(/\(?annuali[sz]ed (?:to|at)\b.*/i, '');
    if (value < 20000 && PER_CHEQUE.test(before.replace(PAYOUT, ' ')) && !PERIODS.some(([, pattern]) => pattern.test(own))) score = -1;
    const rangeWithNext = /^ ?(?:-|–|—|to) ?$/.test(text.slice(end, matches[i + 1]?.index ?? end));
    return { value, currency, currencyConfidence: named || symbol !== '$' ? 0.95 : 0.85, score, period, rangeWithNext };
  }).filter((c) => c.value > 0);
}

const guessPeriod = (value) => (value >= 12000 ? 'year' : value < 500 ? 'hour' : 'month');
const PLAUSIBLE = { year: [10000, 1e8], month: [500, 5e6], hour: [5, 2000] };

/**
 * @param {string} text normalised letter text
 * @returns {{ amount: object, period: object, currency: object }} each { value, confidence }
 */
export function findSalary(text) {
  const none = { value: null, confidence: 0 };
  const candidates = readCandidates(text);
  const usable = candidates.filter((c) => c.score >= 0);
  if (!usable.length) return { amount: none, period: none, currency: none };
  // On a tie an annual figure beats its own hourly or monthly restatement, then the first one wins.
  const rank = (c) => c.score * 10 + (c.period === 'year' ? 2 : c.period ? 1 : 0);
  const best = usable.reduce((a, b) => (rank(b) > rank(a) ? b : a));

  const period = best.period ?? guessPeriod(best.value);
  let confidence = [0.2, 0.55, 0.75, 0.93][best.score];
  if (!best.period) confidence -= 0.1;
  const [low, high] = PLAUSIBLE[period];
  if (best.value < low || best.value > high) confidence -= 0.35;
  const rivals = usable.filter((c) => c !== best && c.score === best.score && c.period === best.period && c.value !== best.value);
  if (best.rangeWithNext) confidence = Math.min(confidence, 0.4);
  else if (rivals.length) confidence = Math.min(confidence, 0.5);
  confidence = Math.max(0.1, confidence);
  return {
    amount: { value: best.value, confidence },
    period: { value: period, confidence: best.period ? Math.min(0.95, confidence + 0.02) : Math.min(0.45, confidence) },
    currency: { value: best.currency, confidence: Math.min(best.currencyConfidence, confidence + 0.1) },
  };
}
