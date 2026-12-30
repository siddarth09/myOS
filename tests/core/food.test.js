import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateMeal, FOOD_NAMES, knownMeal } from '../../js/core/food.js';
import { checkFood } from '../../js/core/diet-guard.js';

const labels = (text) => estimateMeal(text).items.map((i) => i.label);
const grams = (text) => estimateMeal(text).items.map((i) => Math.round(i.grams));
const near = (actual, low, high) => assert.ok(actual >= low && actual <= high, `${actual} is not between ${low} and ${high}`);

test('everyday meals land in a sensible range', () => {
  for (const [text, kcal, protein] of [
    ['Oats banana protein smoothie', [420, 580], [30, 42]],
    ['Pasta Alfredo with mixed veggies and mushrooms', [500, 700], [15, 25]],
    ['2 boiled eggs', [140, 160], [12, 13]],
    ['2 rotis with dal and a cup of rice', [550, 720], [20, 30]],
    ['Greek yogurt with berries and honey', [180, 260], [15, 20]],
    ['3 egg omelette and 2 slices of toast', [480, 600], [25, 33]],
  ]) {
    const got = estimateMeal(text);
    near(got.kcal, ...kcal); near(got.protein, ...protein);
    assert.deepEqual(got.unknown, [], text);
  }
});

test('amounts: weights, measures, fractions, words, ranges, and amounts written last', () => {
  assert.deepEqual(grams('200g paneer'), [200]);
  assert.deepEqual(grams('paneer 150 g, eggs x2'), [150, 100]);
  assert.deepEqual(grams('1 1/2 cups rice'), [237]);
  assert.deepEqual(grams('½ cup rice'), [79]);
  assert.deepEqual(grams('half an avocado'), [75]);
  assert.deepEqual(grams('two eggs'), [100]);
  assert.deepEqual(grams('2-3 idlis'), [113]);
  assert.deepEqual(grams('half a cup of milk'), [122]);
  assert.deepEqual(grams('10 almonds'), [12]);
  assert.deepEqual(grams('2 tbsp peanut butter and toast'), [32, 28]);
  assert.deepEqual(grams('2% milk'), [240]);
});

test('the longest name wins, plurals match, and "no sugar" adds none', () => {
  assert.deepEqual(labels('peanut butter toast'), ['peanut butter toast']);
  assert.deepEqual(labels('mac and cheese'), ['mac and cheese']);
  assert.deepEqual(labels('cookies, strawberries, sandwiches, potatoes'), ['cookie', 'strawberry', 'sandwich', 'potato']);
  assert.deepEqual(labels('coffee with no sugar'), ['coffee']);
});

test('what it does not know is named, never guessed', () => {
  assert.deepEqual(estimateMeal('2 eggs and dragon stew').unknown, ['dragon stew']);
  assert.deepEqual(grams('3 zorbs, egg'), [50]);
  assert.deepEqual(estimateMeal('zorb'), { items: [], kcal: 0, protein: 0, unknown: ['zorb'] });
  for (const empty of ['', null, undefined, '  ', '12']) assert.equal(estimateMeal(empty).items.length, 0);
});

test('the food list keeps to the diet', () => {
  for (const name of FOOD_NAMES) assert.ok(checkFood({ name }).ok, name);
  assert.equal(new Set(FOOD_NAMES).size, FOOD_NAMES.length);
});

test('a meal logged before keeps its numbers', () => {
  const known = [{ text: 'Dal rice', protein_g: null, kcal: null }, { text: 'dal  Rice', protein_g: 20, kcal: 510 }, { text: '2 eggs', protein_g: 13, kcal: 150 }];
  assert.equal(knownMeal('Dal rice', known).kcal, 510);
  assert.equal(knownMeal('3 eggs', known), null);
  assert.equal(knownMeal('', known), null);
});

test('spellings Sid uses: channa, multigrain bread, mandarins, biryani rice, veg pizza', () => {
  near(estimateMeal('300 g channa, 8 slices multigrain bread, 3 mandarin, handful grapes').kcal, 1150, 1400);
  near(estimateMeal('200 g rice + 300 g channa').kcal, 650, 850);
  assert.deepEqual(labels('300 g biryani rice'), ['biryani']);
  assert.deepEqual(grams('3 slices cheese veg pizza'), [321]);
  assert.deepEqual(estimateMeal('coconut chips and coconut water').unknown, []);
});
