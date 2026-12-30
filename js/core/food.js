/**
 * Estimates calories and protein from a meal written in plain words: "2 eggs, 1 cup rice and dal".
 * Pure and offline. Plain foods follow typical USDA FoodData Central values; mixed dishes are averages for a
 * common recipe, so they are the rougher half of any estimate.
 */

/** names (first one is shown) | kcal and protein per 100 g | grams in one serving | grams in other measures */
const FOODS = [
  // Eggs. "3 egg omelette" counts eggs, "2 omelettes" counts omelettes.
  ['egg|boiled egg|poached egg', 150, 12.6, 50], ['fried egg', 196, 13.6, 46], ['scrambled egg', 170, 11.5, 60], ['egg white', 52, 10.9, 33, { cup: 243 }],
  ['omelette|omelet|masala omelette|veggie omelette', 190, 12, 130], ['egg omelette|egg omelet|egg masala omelette', 190, 12, 65], ['cheese omelette', 220, 14, 160],
  ['egg bhurji|anda bhurji', 185, 11.5, 70, { bowl: 140, plate: 140, serving: 140 }], ['egg curry|anda curry', 130, 8, 250], ['egg sandwich', 240, 11, 160], ['egg fried rice', 165, 5, 300, { cup: 165 }], ['egg roll|egg wrap|kathi roll', 230, 8.5, 180],
  // Dairy and soy
  ['milk|whole milk', 61, 3.2, 240, { cup: 244 }], ['skim milk|fat free milk', 35, 3.4, 240, { cup: 245 }], ['low fat milk|reduced fat milk', 47, 3.4, 240, { cup: 244 }], ['almond milk', 15, 0.5, 240], ['oat milk', 50, 1.2, 240], ['soy milk', 45, 3.2, 240], ['chocolate milk', 80, 3.2, 240],
  ['yogurt|curd|dahi|yoghurt', 61, 3.5, 200, { cup: 245 }], ['greek yogurt|greek yoghurt|skyr', 73, 9.8, 170, { cup: 227 }], ['raita', 55, 2.7, 120, { cup: 240 }], ['lassi|sweet lassi', 75, 2.6, 250], ['buttermilk|chaas', 30, 1.7, 240], ['kefir', 52, 3.6, 240],
  ['paneer', 300, 18.5, 100, { cup: 150, piece: 20 }], ['tofu', 120, 13, 120, { cup: 250 }], ['tempeh', 192, 20, 100], ['soya chunk|soy chunk|nutrela', 345, 52, 40, { cup: 50 }], ['edamame', 121, 12, 120, { cup: 155 }],
  ['cheese|cheddar', 400, 23, 28, { slice: 20, cup: 113 }], ['mozzarella', 290, 22, 28, { cup: 113 }], ['feta', 265, 14, 28, { cup: 150 }], ['parmesan', 420, 38, 10, { tbsp: 5 }], ['cottage cheese', 90, 11.5, 150, { cup: 220 }], ['cream cheese', 340, 6, 28, { tbsp: 15 }],
  ['butter', 717, 0.9, 10, { tbsp: 14, tsp: 5 }], ['ghee', 890, 0, 10, { tbsp: 13, tsp: 4.5 }], ['cream|heavy cream', 340, 2.8, 30], ['ice cream|gelato', 207, 3.5, 100, { scoop: 66, cup: 132 }],
  // Protein
  ['whey|protein powder|whey protein|protein', 390, 78, 31, { scoop: 31, cup: 90 }], ['protein shake|protein smoothie', 73, 9, 330], ['protein bar', 360, 33, 60],
  // Seafood
  ['salmon|grilled salmon|baked salmon', 206, 22, 150], ['tuna|canned tuna', 116, 25.5, 100, { can: 113 }], ['shrimp|prawn', 99, 24, 100, { piece: 12 }], ['fish|white fish|tilapia|cod|grilled fish', 115, 24, 150], ['sardine', 208, 24.6, 90, { can: 90 }], ['fried fish', 230, 16, 150], ['fish curry', 125, 13, 250], ['shrimp curry|prawn curry', 115, 11, 250], ['shrimp stir fry', 105, 9.5, 300], ['fish taco', 200, 10, 120], ['crab', 90, 18, 100], ['sushi|sushi roll', 145, 5.5, 200, { piece: 30 }],
  ['tuna sandwich', 215, 13, 190], ['tuna salad', 185, 16, 150],
  // Dal and beans
  ['dal|daal|dhal|lentil|tadka dal|dal tadka|lentil curry', 105, 6.3, 220, { cup: 210 }], ['dal makhani', 140, 6, 220, { cup: 220 }], ['dal rice|dal chawal', 122, 4.6, 380], ['khichdi', 110, 4, 300, { cup: 220 }], ['sambar|sambhar', 60, 3, 200, { cup: 240 }], ['rasam', 25, 1, 200, { cup: 240 }], ['lentil soup', 65, 4.5, 300, { cup: 245 }],
  ['chole|chana masala|channa masala|chickpea curry|chhole|cholay', 135, 6, 220, { cup: 220 }], ['rajma|kidney bean curry', 115, 6, 220, { cup: 220 }], ['chickpea|chana|channa|chhana|garbanzo|boiled chana|boiled channa', 164, 8.9, 120, { cup: 164 }], ['black bean', 132, 8.9, 120, { cup: 172 }], ['kidney bean', 127, 8.7, 120, { cup: 177 }], ['bean|baked bean', 115, 6.5, 130, { cup: 180 }], ['sprout|moong sprout|sprout salad', 60, 4.5, 150, { cup: 104 }], ['hummus', 200, 7.5, 50, { tbsp: 15, cup: 246 }], ['falafel', 330, 13, 85, { piece: 17 }],
  // Indian dishes
  ['paneer bhurji', 215, 13, 180], ['palak paneer|saag paneer', 140, 7, 250], ['paneer butter masala|paneer makhani|shahi paneer', 200, 7.5, 250], ['paneer tikka', 230, 14.5, 170], ['paneer tikka masala|paneer curry|kadai paneer|matar paneer', 165, 7.5, 250], ['malai kofta', 200, 5, 250],
  ['aloo gobi|gobi', 95, 2.5, 200], ['aloo|aloo sabzi|aloo sabji', 115, 2, 180], ['sabzi|sabji|vegetable curry|veg curry|veggie curry', 95, 2.5, 200], ['bhindi|okra', 90, 2.2, 150], ['baingan bharta', 85, 1.8, 200], ['kadhi', 80, 3, 250],
  ['roti|chapati|chapatti|phulka|fulka', 275, 8.8, 40], ['naan|garlic naan|butter naan', 300, 9, 90], ['paratha|parantha|plain paratha', 325, 7, 80], ['aloo paratha|stuffed paratha', 250, 5.5, 140], ['paneer paratha', 270, 9.5, 140], ['puri|poori', 370, 6.5, 25], ['kulcha', 290, 8, 100], ['bhatura', 330, 7.5, 90],
  ['dosa|plain dosa', 170, 4, 100], ['masala dosa', 165, 3.7, 200], ['idli', 135, 4.3, 45], ['vada|medu vada', 290, 10, 50], ['uttapam', 170, 4.8, 140], ['upma', 125, 3.2, 220, { cup: 200 }], ['poha', 140, 2.8, 220, { cup: 160 }], ['pongal', 150, 4, 250],
  ['biryani|veg biryani|vegetable biryani|biryani rice|veg biryani rice', 150, 3.6, 300, { cup: 200 }], ['egg biryani', 160, 6, 320, { cup: 200 }], ['pulao|pulav|veg pulao', 145, 3, 250, { cup: 190 }], ['lemon rice|tamarind rice', 170, 3, 250, { cup: 190 }], ['curd rice', 105, 3.2, 300, { cup: 220 }],
  ['samosa', 290, 5, 80], ['pakora|bhajji|pakoda', 290, 7, 100, { piece: 20 }], ['pav bhaji', 155, 4, 350], ['vada pav', 270, 6.5, 150], ['bhel|bhel puri', 170, 4.5, 150], ['pani puri|golgappa', 180, 3.5, 120, { piece: 20 }], ['dhokla', 160, 7, 100, { piece: 35 }],
  ['chutney', 120, 2, 20, { tbsp: 18 }], ['pickle|achar', 150, 1, 10, { tbsp: 15 }], ['papad|papadum', 370, 20, 12],
  ['gulab jamun', 320, 5.5, 50], ['ladoo|laddu', 430, 7, 40], ['kheer', 135, 3.5, 150, { cup: 230 }], ['halwa', 330, 4.5, 100], ['jalebi', 370, 3.5, 50], ['barfi|burfi', 400, 9, 35],
  // Grains, pasta, bread
  ['rice|white rice|basmati rice|jeera rice', 130, 2.7, 180, { cup: 158 }], ['brown rice', 123, 2.7, 180, { cup: 200 }], ['fried rice|veg fried rice', 165, 3.8, 300, { cup: 165 }], ['quinoa', 120, 4.4, 180, { cup: 185 }], ['couscous', 112, 3.8, 160, { cup: 157 }],
  ['oat|rolled oat|overnight oat', 379, 13.2, 40, { cup: 81, tbsp: 5, bowl: 50 }], ['oatmeal|porridge', 71, 2.5, 240, { cup: 234 }], ['chia oatmeal|chia oatmeal bowl|overnight oats bowl', 150, 5, 300], ['granola|muesli', 450, 11, 50, { cup: 110 }], ['cereal|corn flake|cheerio', 375, 8, 40, { cup: 30, bowl: 50 }],
  ['pasta|spaghetti|penne|macaroni', 158, 5.8, 200, { cup: 140 }], ['pasta alfredo|alfredo pasta|fettuccine alfredo|alfredo|white sauce pasta', 165, 5, 300, { cup: 200 }], ['pasta marinara|red sauce pasta|tomato pasta|pasta arrabbiata', 120, 4, 320, { cup: 220 }], ['pesto pasta|pasta pesto', 200, 6, 280, { cup: 190 }], ['mac and cheese|mac cheese|macaroni and cheese', 165, 6.5, 250, { cup: 200 }], ['lasagna|veg lasagna', 135, 6.5, 300],
  ['noodle|hakka noodle|chow mein|lo mein|veg noodle', 150, 4.3, 280, { cup: 160 }], ['ramen', 85, 3.2, 500], ['maggi|instant noodle', 440, 9.5, 75, { pack: 75 }], ['pad thai', 165, 5, 320], ['pho', 45, 2.5, 550],
  ['bread|white bread', 265, 9, 30, { slice: 30 }], ['whole wheat bread|brown bread|wheat bread|multigrain bread|multi grain bread|seeded bread', 250, 12.5, 32, { slice: 32 }], ['sourdough', 270, 10.5, 50, { slice: 50 }], ['toast', 290, 10, 28, { slice: 28 }], ['avocado toast', 210, 5.5, 130, { slice: 130 }], ['peanut butter toast', 385, 14.5, 85], ['french toast', 230, 7.7, 65, { slice: 65 }], ['bagel', 265, 10.5, 105], ['tortilla|wrap', 300, 8, 60], ['bun|pav', 280, 9, 50], ['croissant', 406, 8.2, 60], ['pancake', 227, 6.4, 40], ['waffle', 290, 7.9, 75],
  // Vegetables
  ['vegetable|veggie|veg|mixed vegetable|mixed veggie|mixed veg|stir fry vegetable', 65, 2.6, 120, { cup: 140 }], ['mushroom', 28, 2.6, 80, { cup: 90 }], ['spinach|palak', 23, 2.9, 80, { cup: 60 }], ['broccoli', 35, 2.6, 100, { cup: 130 }], ['cauliflower', 25, 1.9, 100, { cup: 120 }], ['carrot', 41, 0.9, 60, { cup: 125 }], ['pea|green pea', 84, 5.4, 80, { cup: 160 }], ['corn|sweet corn', 96, 3.4, 100, { cup: 155 }], ['tomato', 18, 0.9, 120, { cup: 180 }], ['onion', 40, 1.1, 50, { cup: 160 }], ['cucumber', 15, 0.7, 100, { cup: 110 }], ['bell pepper|capsicum', 28, 1, 100, { cup: 140 }], ['cabbage', 25, 1.3, 90], ['green bean', 35, 1.9, 100, { cup: 125 }], ['zucchini', 17, 1.2, 120], ['lettuce', 15, 1.4, 50], ['kale', 35, 2.9, 60], ['asparagus', 22, 2.4, 100], ['beetroot|beet', 44, 1.7, 100], ['olive', 145, 1, 30, { piece: 4 }],
  ['potato|boiled potato|baked potato', 90, 2.2, 170, { cup: 150 }], ['sweet potato', 90, 2, 150, { cup: 200 }], ['mashed potato', 113, 1.9, 210, { cup: 210 }], ['fry|french fry', 312, 3.4, 117], ['hash brown', 265, 3, 80],
  ['salad|green salad|garden salad', 40, 1.5, 180, { cup: 70 }], ['caesar salad', 140, 5, 220], ['greek salad', 105, 3.5, 250], ['soup|tomato soup|vegetable soup|veg soup', 45, 1.5, 300, { cup: 245 }],
  // Fruit
  ['banana', 89, 1.1, 118, { cup: 150 }], ['apple', 52, 0.3, 182, { cup: 125, slice: 20 }], ['orange', 47, 0.9, 140], ['mandarin|clementine|tangerine|cutie|satsuma', 53, 0.8, 75], ['mango', 60, 0.8, 200, { cup: 165 }], ['berry|mixed berry', 55, 0.8, 100, { cup: 145 }], ['blueberry', 57, 0.7, 100, { cup: 148, piece: 1.4 }], ['strawberry', 32, 0.7, 120, { cup: 150, piece: 12 }], ['raspberry', 52, 1.2, 100, { cup: 123 }], ['grape', 69, 0.7, 120, { cup: 150, piece: 5 }], ['pineapple', 50, 0.5, 150, { cup: 165 }], ['watermelon', 30, 0.6, 280, { cup: 152 }], ['papaya', 43, 0.5, 150, { cup: 145 }], ['pear', 57, 0.4, 178], ['peach', 39, 0.9, 150], ['kiwi', 61, 1.1, 70], ['pomegranate', 83, 1.7, 100, { cup: 174 }], ['avocado', 160, 2, 100, { piece: 150, cup: 150 }], ['fruit|mixed fruit|fruit salad', 55, 0.7, 150, { cup: 160 }], ['date', 280, 2, 24, { piece: 8 }], ['coconut chip|coconut flake|desiccated coconut', 660, 6.9, 15, { tbsp: 5, cup: 60 }], ['raisin', 299, 3, 30, { tbsp: 9 }],
  // Nuts, seeds, spreads
  ['almond|badam', 579, 21, 28, { piece: 1.2, cup: 143 }], ['cashew', 553, 18, 28, { piece: 1.6, cup: 137 }], ['walnut', 654, 15, 28, { piece: 4, cup: 100 }], ['pistachio', 560, 20, 28, { piece: 0.7, cup: 123 }], ['peanut', 567, 26, 28, { piece: 0.8, cup: 146 }], ['nut|mixed nut|trail mix|dry fruit', 590, 18, 30, { cup: 140 }], ['makhana', 350, 9.7, 25, { cup: 15 }],
  ['peanut butter|pb', 588, 25, 32, { tbsp: 16, tsp: 5 }], ['almond butter', 614, 21, 32, { tbsp: 16, tsp: 5 }], ['nutella', 540, 6, 30, { tbsp: 18, tsp: 6 }], ['chia seed|chia', 486, 17, 12, { tbsp: 12, tsp: 4 }], ['flax seed|flaxseed|flax', 534, 18, 10, { tbsp: 10, tsp: 3 }], ['pumpkin seed', 559, 30, 28, { tbsp: 9 }], ['sunflower seed', 584, 21, 28, { tbsp: 9 }],
  ['oil|olive oil', 884, 0, 10, { tbsp: 13.5, tsp: 4.5 }], ['mayo|mayonnaise', 680, 1, 14, { tbsp: 14 }], ['ketchup', 100, 1, 17, { tbsp: 17 }], ['guacamole|guac', 155, 2, 60, { tbsp: 15 }], ['salsa', 30, 1.5, 60, { tbsp: 16 }], ['pesto', 460, 5, 20, { tbsp: 15 }], ['alfredo sauce|white sauce', 180, 3.5, 100, { tbsp: 15, cup: 240 }], ['marinara|tomato sauce|pasta sauce', 50, 1.5, 120, { cup: 250 }],
  ['honey', 304, 0.3, 14, { tbsp: 21, tsp: 7 }], ['sugar', 387, 0, 8, { tbsp: 12.5, tsp: 4 }], ['jaggery|gur', 383, 0.4, 10, { tbsp: 15, tsp: 5 }], ['maple syrup|syrup', 260, 0, 20, { tbsp: 20 }], ['jam|jelly', 278, 0.4, 20, { tbsp: 20 }],
  // Meals out
  ['pizza|cheese pizza|veggie pizza|veg pizza|margherita pizza|cheese veg pizza|veg cheese pizza|cheese veggie pizza|paneer pizza', 260, 11, 214, { slice: 107, piece: 107 }], ['veggie burger|veg burger|bean burger', 215, 9, 220], ['burrito|bean burrito|veggie burrito', 190, 7, 350], ['burrito bowl|chipotle bowl|veggie bowl|sofritas bowl', 135, 5, 500], ['taco|bean taco', 210, 7.5, 100], ['quesadilla|cheese quesadilla', 300, 12, 170], ['nacho', 320, 7, 200], ['sandwich|veg sandwich|veggie sandwich', 215, 7, 180], ['veggie sub|sub|veg sub', 170, 7, 230], ['egg and cheese sandwich|egg cheese sandwich', 255, 12.5, 160], ['paneer wrap|paneer roll', 240, 9.5, 200], ['shrimp fried rice|prawn fried rice', 160, 7.5, 300], ['grilled cheese|cheese sandwich', 330, 13, 125], ['momo|veg momo|dumpling|veg dumpling', 170, 5.5, 160, { piece: 25 }], ['spring roll', 220, 4.5, 60], ['poke bowl', 135, 8, 450], ['stir fry|veggie stir fry', 85, 3.5, 280], ['manchurian|gobi manchurian', 180, 4, 220],
  // Snacks and sweets
  ['chip|potato chip', 536, 7, 28], ['popcorn', 450, 10, 25, { cup: 8 }], ['cookie|biscuit', 480, 5.5, 16], ['brownie', 430, 5, 60], ['cake', 370, 4.5, 90, { slice: 90 }], ['muffin', 375, 5.5, 110], ['donut|doughnut', 420, 5.5, 60], ['chocolate', 540, 7, 30, { piece: 10 }], ['dark chocolate', 590, 8, 28, { piece: 10 }], ['granola bar', 450, 9, 35], ['cracker', 480, 9, 28, { piece: 4 }], ['cheesecake', 320, 5.5, 125],
  // Drinks
  ['water|green tea|black tea|black coffee|herbal tea|espresso|electrolyte', 1, 0, 240], ['tea|chai|masala chai|milk tea', 45, 1.5, 200, { cup: 200 }], ['coffee|filter coffee', 30, 1.2, 240], ['latte|cappuccino', 50, 3.2, 350], ['hot chocolate', 80, 3.5, 250], ['smoothie|fruit smoothie|milkshake', 75, 2.5, 330], ['orange juice|juice|apple juice', 46, 0.5, 240], ['coconut water', 19, 0.5, 240], ['soda|coke|cola|sprite', 42, 0, 355, { can: 355 }], ['diet coke|coke zero|diet soda', 0, 0, 355, { can: 355 }], ['beer', 43, 0.5, 355], ['wine', 84, 0.1, 150],
];

/** Singular and plural, "ie" and "y", all end up the same. */
function stem(word) {
  let w = word;
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1).replace(/(ch|sh|ss|o|x)e$/, '$1');
  return w.length > 3 ? w.replace(/(ie|y)$/, 'i') : w;
}
const stems = (text) => (text.match(/[a-z]+/g) ?? []).map(stem);

const BY_NAME = new Map();
let longest = 1;
for (const [names, kcal, protein, serving, measures = {}] of FOODS) {
  const [label] = names.split('|');
  for (const name of names.split('|')) {
    const words = stems(name);
    longest = Math.max(longest, words.length);
    BY_NAME.set(words.join(' '), { label, kcal, protein, serving, measures });
  }
}
/** Every food the list knows, for the diet rule's test. */
export const FOOD_NAMES = FOODS.flatMap(([names]) => names.split('|'));

const WEIGHTS = { g: 1, gm: 1, gram: 1, kg: 1000, oz: 28.35, ounce: 28.35, lb: 453.6, pound: 453.6, ml: 1, l: 1000, liter: 1000, litre: 1000 };
const MEASURES = {
  cup: 'cup', katori: 'katori', tbsp: 'tbsp', tablespoon: 'tbsp', tsp: 'tsp', teaspoon: 'tsp', spoon: 'tbsp', slice: 'slice', piece: 'piece', pc: 'piece', scoop: 'scoop', glass: 'glass',
  bowl: 'bowl', plate: 'plate', serving: 'serving', portion: 'serving', can: 'can', pack: 'pack', packet: 'pack', handful: 'handful',
};
const USUAL = { cup: 200, katori: 150, tbsp: 15, tsp: 5, glass: 240, handful: 30, scoop: 30 };
const UNITS = new Map([...Object.keys(WEIGHTS), ...Object.keys(MEASURES)].map((name) => [stem(name), name]));
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, half: 0.5, quarter: 0.25, couple: 2 };
const BREAKS = new Set(['and', 'with', 'plus', 'n']);
/** Words that say how or how fresh, not what. */
const IGNORED = new Set(('of the my some few little bit x in on for to from at style mixed fresh boiled cooked grilled baked roasted steamed sauteed tossed toasted homemade hot cold iced warm large big small medium '
  + 'whole plain spicy indian leftover side topped topping extra raw sliced chopped diced organic light sized size unsweetened sweetened ripe frozen dry about around approx ate had lunch dinner breakfast snack subway chipotle').split(' ').map(stem));

function tokens(text) {
  const clean = text.toLowerCase().normalize('NFKD').replace(/\u2044/g, '/').replace(/[\u0300-\u036f'’]/g, '')
    .replace(/\d+(?:\.\d+)?\s*%/g, ' ')
    .replace(/(\d+)\s+(\d+)\/(\d+)/g, (_, whole, a, b) => String(Number(whole) + a / (Number(b) || 1)))
    .replace(/(\d+)\/(\d+)/g, (_, a, b) => String(a / (Number(b) || 1)))
    .replace(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/g, (_, a, b) => String((Number(a) + Number(b)) / 2));
  return clean.match(/\d+(?:\.\d+)?|[a-z]+|[,;+&/\n]/g) ?? [];
}

function gramsOf(food, amount, unit) {
  const n = amount ?? 1;
  if (WEIGHTS[unit]) return n * WEIGHTS[unit];
  const measure = MEASURES[unit];
  if (!measure) return n * (amount === null ? food.serving : food.measures.piece ?? food.serving);
  return n * (food.measures[measure] ?? USUAL[measure] ?? food.serving);
}

/**
 * @param {string} text what was eaten
 * @returns {{ items: { label: string, grams: number, kcal: number, protein: number }[], kcal: number, protein: number, unknown: string[] }}
 *   unknown lists the words no food was found for; their calories are not in the total.
 */
export function estimateMeal(text) {
  const list = tokens(text ?? '');
  const found = [];
  const unknown = [];
  let amount = null; let unit = null; let lastHere = null; let skip = false; let wasUnknown = false;
  // "paneer 100 g" and "eggs x2" put the amount last.
  const endPart = () => {
    if (lastHere && lastHere.bare && (amount !== null || unit)) Object.assign(lastHere, { amount, unit });
    amount = null; unit = null; lastHere = null; skip = false; wasUnknown = false;
  };
  for (let i = 0; i < list.length;) {
    const word = list[i];
    // A name that contains "and" comes before the "and" that separates.
    let size = Math.min(longest, list.length - i);
    let food;
    for (; size > 0 && !food; size -= 1) food = BY_NAME.get(list.slice(i, i + size).map(stem).join(' '));
    if (food) {
      size += 1;
      if (!skip) { lastHere = { food, amount, unit, bare: amount === null && !unit }; found.push(lastHere); }
      amount = null; unit = null; skip = false; wasUnknown = false; i += size;
      continue;
    }
    i += 1;
    if (/^[,;+&/\n]$/.test(word) || BREAKS.has(word)) { endPart(); continue; }
    if (/^\d/.test(word)) { amount = Number(word); wasUnknown = false; continue; }
    if (word === 'no' || word === 'without') { skip = true; continue; }
    if (word in NUMBERS) { amount = amount !== null && NUMBERS[word] !== 1 ? amount * NUMBERS[word] : amount ?? NUMBERS[word]; continue; }
    const measure = UNITS.get(stem(word));
    if (measure) { unit = measure; continue; }
    if (IGNORED.has(stem(word))) continue;
    if (wasUnknown) unknown.push(`${unknown.pop()} ${word}`); else unknown.push(word);
    wasUnknown = true;
    // The amount belonged to the food nobody recognised.
    amount = null; unit = null;
  }
  endPart();
  const items = found.map(({ food, amount: n, unit: u }) => {
    const grams = gramsOf(food, n, u);
    return { label: food.label, grams, kcal: grams * food.kcal / 100, protein: grams * food.protein / 100 };
  });
  const sum = (key) => items.reduce((total, item) => total + item[key], 0);
  return { items, kcal: Math.round(sum('kcal') / 5) * 5, protein: Math.round(sum('protein')), unknown };
}

const sameText = (text) => stems((text ?? '').toLowerCase()).join(' ') + (text ?? '').replace(/[^\d.]+/g, ' ').trimEnd();

/**
 * The same meal as before keeps the numbers it had, so a correction is needed only once.
 * @param {string} text @param {{ text: string, protein_g: number|null, kcal: number|null }[]} known newest first
 */
export function knownMeal(text, known) {
  const wanted = sameText(text);
  return wanted.trim() ? known.find((k) => (k.kcal ?? null) !== null && (k.protein_g ?? null) !== null && sameText(k.text) === wanted) ?? null : null;
}
