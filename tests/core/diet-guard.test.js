import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { FORBIDDEN, checkFood } from '../../js/core/diet-guard.js';

test('blocks every forbidden word, any case, singular and plural', () => {
  for (const word of FORBIDDEN) {
    for (const name of [word, `${word}s`, `Spicy ${word.toUpperCase()} bowl`, `${word}, rice`]) {
      assert.deepEqual(checkFood({ name }), { ok: false, matches: [word] }, name);
    }
  }
});

test('checks ingredients too and reports each word once', () => {
  const result = checkFood({ name: 'Fried rice', ingredients: ['rice', 'Bacon', 'smoked ham', 'bacon bits'] });
  assert.deepEqual(result, { ok: false, matches: ['bacon', 'ham'] });
});

test('allows eggs, seafood, vegetarian food and look-alike words', () => {
  const allowed = [
    'Masala omelette', 'Boiled eggs', 'Egg bhurji with roti', 'Paneer bhurji', 'Dal + rice', 'Grilled salmon with rice',
    'Shrimp stir-fry', 'Tuna sandwich', 'Tuna steak', 'Salmon steaks', 'Fish steak', 'Graham cracker', 'Shamrock shake',
    'Hamburger bun', 'Goat cheese salad', "Goat's cheese tart", 'Goat’s milk yogurt', 'Champignon mushrooms', 'Broccoli',
    'Vegan sausage', 'Veggie meatballs', 'Vegetarian keema', 'Plant-based steak', 'Soy  chicken', 'Mock duck',
  ];
  for (const name of allowed) assert.deepEqual(checkFood({ name }), { ok: true, matches: [] }, name);
});

test('an exception covers only itself', () => {
  assert.deepEqual(checkFood({ name: 'Goat cheese and goat curry' }).matches, ['goat']);
  assert.deepEqual(checkFood({ name: 'Vegan sausage with bacon' }).matches, ['bacon']);
  assert.deepEqual(checkFood({ name: 'Vegan tuna steak bacon' }).matches, ['bacon']);
});

test('empty input is fine', () => {
  for (const food of [undefined, {}, { name: null, ingredients: null }, { name: '', ingredients: [] }]) {
    assert.equal(checkFood(food).ok, true);
  }
});

test('the SQL trigger uses the same word list', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const file = readdirSync(dir).filter((f) => f.includes('diet_guard')).sort().at(-1);
  const sql = readFileSync(new URL(file, dir), 'utf8').replace(/'\s*\|\|\s*'/g, '');
  const words = /'\((chicken\|[a-z|]+)\)/.exec(sql)[1].split('|');
  assert.deepEqual(words, FORBIDDEN);
});
