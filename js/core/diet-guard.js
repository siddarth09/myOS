/** Sid is eggetarian plus seafood. The quick_meals trigger in SQL mirrors this list and these exceptions. */

export const FORBIDDEN = [
  'chicken', 'beef', 'mutton', 'lamb', 'goat', 'pork', 'bacon', 'ham', 'veal', 'venison', 'turkey', 'duck',
  'sausage', 'pepperoni', 'salami', 'prosciutto', 'keema', 'kheema', 'kozhi', 'koli', 'gosht', 'murgh',
  'steak', 'meatball', 'chorizo', 'pancetta', 'brisket', 'pastrami', 'kielbasa', 'bison', 'quail', 'poultry',
];

const WORDS = FORBIDDEN.join('|');
const ALLOWED_PHRASES = new RegExp(
  `\\b(?:goat(?:'s)? (?:cheese|milk)s?|(?:tuna|salmon|fish) steaks?`
  + `|(?:vegan|veggie|vegetarian|plant-based|soy|mock) (?:${WORDS})(?:e?s)?)\\b`, 'g');
const FORBIDDEN_WORD = new RegExp(`\\b(${WORDS})(?:e?s)?\\b`, 'g');

function matchesIn(text) {
  const clean = String(text ?? '').toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ')
    .replace(ALLOWED_PHRASES, ' ');
  return Array.from(clean.matchAll(FORBIDDEN_WORD), (m) => m[1]);
}

/**
 * @param {{ name?: string, ingredients?: string[] | string | null }} food
 * @returns {{ ok: boolean, matches: string[] }} the forbidden words found, in list form
 */
export function checkFood({ name, ingredients } = {}) {
  const texts = [name, ...[ingredients ?? []].flat()];
  const matches = [...new Set(texts.flatMap(matchesIn))];
  return { ok: matches.length === 0, matches };
}
