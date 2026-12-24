/**
 * Reads the text of an offer letter with heuristics (CLAUDE.md §5.3). Every field carries a confidence
 * from 0 to 1; Sid confirms them all, so a doubtful value is returned with a low number, not hidden.
 */
import { findSalary } from './offer-parse-money.js';
import { isValidIso } from '../util/dates.js';

const NOTHING = Object.freeze({ value: null, confidence: 0 });
const field = (value, confidence) => (value ? { value, confidence: Math.round(Math.min(0.98, confidence) * 100) / 100 } : { ...NOTHING });

/** One line of text, with the damage PDF extraction does to spacing repaired. */
export function normalise(text) {
  return String(text ?? '')
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[‐‑]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.;:)])/g, '$1')
    .replace(/(\d), (\d{3})(?!\d)/g, '$1,$2')
    .replace(/([$£€₹]) (\d)/g, '$1$2')
    .trim();
}

// ---- Company ----

const NAME_WORD = '(?!\\w+:)(?:[A-Z0-9][\\w&\'-]*(?:\\.[A-Za-z]{2,})?|&)';
const NAME = `(${NAME_WORD}(?: ${NAME_WORD}){0,4})`;
const LEGAL = /,? (?:Inc|Incorporated|LLC|L\.L\.C|Ltd|Limited|Corp|Corporation|GmbH|PLC|Plc|plc|Pvt|Private|Co|AS|AB|BV)\b\.?/g;
const NOT_A_NAME = /^(?:(?:january|february|march|april|may|june|july|august|september|october|november|december)(?: \d.*)?|we|i|you|your|our|the|this|it|company|employer|position|role|dear|offer|congratulations|human resources|hr|sincerely|on|in|at|as)$/i;
const COMPANY_PATTERNS = [
  [new RegExp(`(?:[Tt]rading as|[Dd]oing business as|[Dd]\\/?[Bb]\\/?[Aa]|[Tt]\\/[Aa]) "?${NAME}`, 'g'), 0.97],
  [new RegExp(`${NAME}(?:,? (?:Inc|LLC|Ltd|Limited|Corp|GmbH|PLC)\\.?)?,? \\((?:the |hereinafter )*"?(?:the )?"?(?:Company|Employer)`, 'g'), 0.95],
  [new RegExp(`[Oo]n behalf of ${NAME}`, 'g'), 0.92],
  [new RegExp(`${NAME}(?:,? (?:Inc|LLC|Ltd|Limited|Corp|GmbH|PLC)\\.?)?,? (?:is|are) (?:very |truly |absolutely )?(?:pleased|delighted|excited|thrilled|happy|proud)`, 'g'), 0.92],
  [new RegExp(`(?:[Jj]oin|[Jj]oining|[Ww]elcome to) (?:the (?:team|family) at )?${NAME}`, 'g'), 0.82],
  [new RegExp(`(?:[Oo]ffer(?:ed)?|[Ee]mployment|[Pp]osition|[Rr]ole|[Ee]mployed|[Aa]s an?)\\b[^.;:]{0,90}? (?:at|with|by|from) ${NAME}`, 'g'), 0.8],
  [new RegExp(`(?:Company|Employer): ?${NAME}`, 'g'), 0.85],
];
/** Words that follow "Humanoid" in job titles, where it is not the company. */
const TITLE_WORD = '(?:Robot|Robotics|Robots|Locomotion|Manipulation|Controls?|Software|Hardware|Systems?|Perception|Platform|Mechanical|Motion|Engineer|Research)';

const cleanCompany = (raw) => (/\b(?:We|I|Company|You)$/.test(raw) ? '' : raw)
  .replace(/^.*\bDear [\w'-]+ /, '')
  .split(/ (?:Dear|Date|Re|Start|Position|Designation|Job|Title|Salary|Location|Base|Compensation|Your|We|This|The)\b/)[0]
  .replace(LEGAL, '').replace(/[,.&' -]+$/, '').replace(/^The /, '').trim();
const key = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function findCompany(text, knownCompanies) {
  const known = new Map(knownCompanies.filter(Boolean).map((name) => [key(name), name]));
  const scores = new Map(); // key → { name, confidence, hits }
  const add = (found, confidence) => {
    // A name glued to the words before it ("Siddarth Boston Dynamics") still ends in the known company.
    const name = [...known.values()].find((n) => found.toLowerCase().endsWith(` ${n.toLowerCase()}`)) ?? found;
    const k = key(name);
    const entry = scores.get(k) ?? { name: known.get(k) ?? name, confidence: 0, hits: 0 };
    entry.confidence = Math.max(entry.confidence, confidence);
    entry.hits++;
    scores.set(k, entry);
  };

  for (const [pattern, confidence] of COMPANY_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const name = cleanCompany(match[1]);
      if (name.length < 2 || NOT_A_NAME.test(name) || /^\d+$/.test(name)) continue;
      add(name, known.has(key(name)) ? confidence + 0.05 : confidence);
    }
  }
  for (const [k, name] of known) {
    // Case matters: "humanoid robots" is a phrase, "Humanoid" may be the company.
    // A letterhead may set the whole name in capitals.
    const mentions = text.match(new RegExp(`(?<![\\w-])(?:${escape(name)}|${escape(name.toUpperCase())})(?![\\w-])(?! ${TITLE_WORD}\\b)`, 'g'))?.length ?? 0;
    if (mentions && !scores.has(k)) add(name, mentions > 1 ? 0.55 : 0.4);
  }
  const legal = new RegExp(`${NAME},? (?:Inc\\.|LLC|Ltd|Limited|GmbH|Corp\\.|PLC)`).exec(text);
  if (legal && !scores.size) add(cleanCompany(legal[1]), 0.5);

  const ranked = [...scores.values()].sort((a, b) => b.confidence - a.confidence || b.hits - a.hits);
  if (!ranked.length) return { ...NOTHING };
  const [best, second] = ranked;
  const contested = second && best.confidence - second.confidence < 0.06 && !key(second.name).includes(key(best.name));
  return field(best.name, best.confidence + (best.hits > 1 ? 0.03 : 0) - (contested ? 0.25 : 0));
}

// ---- Role ----

const LABEL = '(?:Start|Designation|Job|Location|Department|Report|Reports|Reporting|Salary|Base|Annual|Compensation|Manager|Employment|Status|Date|Company|Team|Dear|Your|We|This|The|You|Hourly|Monthly)\\b';
const ROLE_WORD = `(?!${LABEL}|\\w+:)(?:[SJ]r\\.|[A-Z][\\w+#/.'-]*[\\w+#]|[A-Z]|&|[1-9]\\b)`;
const ROLE = `(${ROLE_WORD}(?:(?:,? | - | – | / )(?:(?:of|and|for|in) )?${ROLE_WORD}){0,8}(?: \\([A-Z][\\w ]{0,20}\\))?)`;
const ROLE_NOUN = /\b(?:engineer|scientist|developer|researcher|technician|manager|lead|specialist|architect|roboticist|analyst|designer|fellow|associate|director|staff|intern)\b/i;
const ROLE_PATTERNS = [
  [new RegExp(`(?:[Pp]osition|[Pp]ost|[Rr]ole|(?:[Jj]ob )?[Tt]itle)(?: (?:of|as|is|will be)|:) (?:an? |the |our )?"?${ROLE}`, 'g'), 0.92],
  [new RegExp(`(?:offer(?:ing)? you|you|for|in|to) (?:the|our) (?:full-time |part-time |exempt |permanent )*"?${ROLE}"? (?:position|role)`, 'g'), 0.9],
  [new RegExp(`\\b[Aa]s (?:an?|our|the|its) (?:full-time |permanent |new |next )*"?${ROLE}`, 'g'), 0.85],
  [new RegExp(`(?:[Ee]mployment|[Oo]ffer|[Jj]oin)\\b[^.;:]{0,60}? as ${ROLE}`, 'g'), 0.75],
];
/** The sender describing themselves or the manager: "I work as a Senior Engineering Manager", "As the Hiring Manager, I am". */
const SENDER_BEFORE = /\b(?:I|I am|I'm|my role|my position|who|reports? to|reporting to)(?: \w+){0,3} ?$/i;
const SENDER_AFTER = /^"?[^.;:]{0,60}?, (?:I|we)\b/;
const LOWERCASE_ROLE = /(?:position|role|job|employment|you) (?:of|as) (?:an? |the |our )?((?:[a-z][a-z/-]* ){0,5}(?:engineer|scientist|developer|researcher|technician|roboticist|architect|manager))\b/i;

function findRole(text, company) {
  let best = NOTHING;
  for (const [pattern, confidence] of ROLE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      let value = match[1].replace(/[ ,.&/–-]+$/, '');
      if (company) value = value.replace(new RegExp(`,? (?:at )?${escape(company)}$`), '');
      const sender = SENDER_BEFORE.test(text.slice(Math.max(0, match.index - 40), match.index))
        || (/^as /i.test(match[0]) && SENDER_AFTER.test(text.slice(match.index + match[0].length)));
      if (sender) continue;
      const score = confidence - (ROLE_NOUN.test(value) ? 0 : 0.45);
      if (value.length > 2 && score > best.confidence) best = { value, confidence: score };
    }
  }
  if (best.confidence < 0.6) {
    const match = LOWERCASE_ROLE.exec(text);
    if (match) best = { value: match[1], confidence: 0.6 };
  }
  return field(best.value, best.confidence);
}

// ---- Start date ----

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const DATE = new RegExp([
  `\\b${MONTH} ?(\\d{1,2})(?:st|nd|rd|th)?,? ?(\\d{4})\\b`,
  `\\b(\\d{1,2})(?:st|nd|rd|th)?(?: day)?(?: of)? ?${MONTH},? ?(\\d{4})\\b`,
  '\\b(\\d{4})-(\\d{2})-(\\d{2})\\b',
  '\\b(\\d{1,2})([/.-])(\\d{1,2})\\11(\\d{4})\\b',
].join('|'), 'gi');
const START_WORDS = /start(?:ing)? date|(?:start|begin|commence|join|report)(?:s|ing)?(?: (?:work|employment|with us|us|for work))? (?:on|from|date)|commenc\w+|first day|date of joining|joining date|effective(?: date)?|(?:to|will|you|you'll) (?:start|begin|join)|\bstart(?:ing|s)?:/gi;
const OTHER_DATE_WORDS = /expir\w*|respond|accept\w*|sign(?:ed|ing)?\b|return\w*|no later than|valid|deadline|vest\w*|dated|until|review|interview\w*|before|letter date|born|birth/gi;

const lastIndex = (text, pattern) => [...text.matchAll(pattern)].at(-1)?.index ?? -1;

function toIso(match, currency) {
  const pad = (n) => String(n).padStart(2, '0');
  const month = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const [, m1, d1, y1, d2, m2, y2, y3, m3, d3, a, sep, b, y4] = match;
  let iso;
  let penalty = 0;
  if (m1) iso = `${y1}-${pad(month(m1))}-${pad(d1)}`;
  else if (m2) iso = `${y2}-${pad(month(m2))}-${pad(d2)}`;
  else if (y3) iso = `${y3}-${m3}-${d3}`;
  else {
    const usOrder = sep !== '.' && (currency === null || currency === 'USD');
    const dayFirst = Number(a) > 12 || (Number(b) <= 12 && !usOrder);
    iso = dayFirst ? `${y4}-${pad(b)}-${pad(a)}` : `${y4}-${pad(a)}-${pad(b)}`;
    // 06/01/2027 reads both ways; the currency only hints at which.
    if (Number(a) <= 12 && Number(b) <= 12 && a !== b) penalty = 0.3;
  }
  return isValidIso(iso) ? { iso, penalty } : null;
}

function findStartDate(text, currency) {
  const found = [];
  let from = 0;
  for (const match of text.matchAll(DATE)) {
    const before = text.slice(Math.max(from, match.index - 110), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 45);
    from = match.index + match[0].length;
    const date = toIso(match, currency);
    if (!date) continue;
    const start = lastIndex(before, START_WORDS);
    const other = lastIndex(before, OTHER_DATE_WORDS);
    let confidence = 0;
    if (start >= 0 && start >= other) confidence = /start|join|first|commenc|begin/i.test(before.slice(start)) ? 0.93 : 0.65;
    else if (other < 0 && /^,? ?(?:is|as|will be) (?:your|the|our) (?:\w+ )?(?:first day|start)/i.test(after)) confidence = 0.85;
    if (confidence) found.push({ iso: date.iso, confidence: confidence - date.penalty });
  }
  found.sort((a, b) => b.confidence - a.confidence);
  if (!found.length) return { ...NOTHING };
  const conflict = found.some((f) => f.iso !== found[0].iso && found[0].confidence - f.confidence < 0.1);
  return field(found[0].iso, found[0].confidence - (conflict ? 0.3 : 0));
}

/**
 * @param {string} text
 * @param {{ knownCompanies?: string[] }} [options]
 * @returns {Record<'company'|'role'|'startDate'|'salaryAmount'|'salaryPeriod'|'currency', { value: any, confidence: number }>}
 */
export function parseOffer(text, { knownCompanies = [] } = {}) {
  const clean = normalise(text);
  const { amount, period, currency } = findSalary(clean);
  const company = findCompany(clean, knownCompanies);
  return {
    company,
    role: findRole(clean, company.value),
    startDate: findStartDate(clean, currency.value),
    salaryAmount: field(amount.value, amount.confidence),
    salaryPeriod: field(period.value, period.confidence),
    currency: field(currency.value, currency.confidence),
  };
}
