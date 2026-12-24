/**
 * Everything a new account starts with. Data only: the gate list, targets, and lists below
 * can change without touching module code.
 */
import { deterministicId } from './util/id.js';
import { firstSundayOfNovember } from './util/dates.js';

/** Which goals wait for an offer: only the bike and the two trips. Daily life is open from day one. Copied to goals.gated_by_offer. */
export const GATE_DEFAULTS = {
  career: false,
  bike: true,
  half_marathon: true,
  ebc: true,
  fitness_mind: false,
  life_admin: false,
};

const RACE_DATE = firstSundayOfNovember(2027);

const settings = {
  display_name: 'Sid',
  timezone: 'America/New_York',
  units: 'km',
  protein_target_g: 110,
  water_target_ml: 3000,
  weekly_app_target: 10,
  weekly_outreach_target: 5,
  manual_unlock: false,
  theme_accent: 'cyan',
  ai_extraction: false,
  base_weekly_km: 15,
  long_run_km: 8,
};

const goals = [
  { key: 'career', title: 'Land a humanoid robotics role', description: 'Full-time role at a humanoid robotics company. First choice: Humanoid.', target_date: null },
  { key: 'bike', title: 'Buy my first bike', description: 'Research, shortlist, and buy it with the first salary.', target_date: null },
  { key: 'half_marathon', title: 'Finish the BAA Half Marathon', description: 'Train for and finish the race in November 2027.', target_date: RACE_DATE },
  { key: 'ebc', title: 'Trek to Everest Base Camp', description: 'Complete the trek by the end of 2027.', target_date: '2027-12-31' },
  { key: 'fitness_mind', title: 'Stronger body, steadier mind', description: 'Train three times a week and meditate every day.', target_date: '2027-12-31' },
  { key: 'life_admin', title: 'Run life well', description: 'Keep expenses, diet, and daily habits on track.', target_date: '2027-12-31' },
];

const companies = [
  { name: 'Humanoid', website: 'https://thehumanoid.ai', tier: 1, is_humanoid: true, notes: 'First choice. London-based maker of the HMND robots.' },
  { name: 'Boston Dynamics', website: 'https://bostondynamics.com', tier: 2, is_humanoid: true, notes: 'Atlas. Waltham, MA.' },
  { name: 'Figure', website: 'https://www.figure.ai', tier: 2, is_humanoid: true, notes: 'Bay Area, CA.' },
  { name: 'Agility Robotics', website: 'https://www.agilityrobotics.com', tier: 2, is_humanoid: true, notes: 'Digit. Oregon.' },
  { name: 'Apptronik', website: 'https://apptronik.com', tier: 2, is_humanoid: true, notes: 'Apollo. Austin, TX.' },
  { name: '1X Technologies', website: 'https://www.1x.tech', tier: 2, is_humanoid: true, notes: 'NEO. Bay Area, CA and Norway.' },
  { name: 'Tesla', website: 'https://www.tesla.com/careers', tier: 2, is_humanoid: true, notes: 'Optimus.' },
  { name: 'Sanctuary AI', website: 'https://www.sanctuary.ai', tier: 2, is_humanoid: true, notes: 'Vancouver, Canada.' },
  { name: 'Physical Intelligence', website: 'https://www.physicalintelligence.company', tier: 2, is_humanoid: false, notes: 'Robot foundation models. San Francisco, CA.' },
  { name: 'Skild AI', website: 'https://www.skild.ai', tier: 2, is_humanoid: false, notes: 'Robot foundation models. Pittsburgh, PA.' },
  { name: 'RAI Institute', website: 'https://rai-inst.com', tier: 2, is_humanoid: false, notes: 'Robotics research. Cambridge, MA.' },
  { name: 'Toyota Research Institute', website: 'https://www.tri.global', tier: 2, is_humanoid: false, notes: 'Robot learning. Cambridge, MA and Los Altos, CA.' },
];

const races = [{ key: 'half', name: 'BAA Half Marathon', race_date: RACE_DATE, goal_time_s: null, kind: 'half', notes: null }];

const treks = [{
  key: 'ebc', name: 'Everest Base Camp', window_start: '2027-12-01', window_end: '2027-12-31', planned_start: '2027-12-04',
  budget_target: null, currency: 'USD', notes: null,
}];

const savings_goals = [
  { key: 'bike', title: 'First bike' },
  { key: 'ebc', title: 'Everest Base Camp' },
].map((goal) => ({ ...goal, target_amount: null, currency: 'USD', start_funding_on: null, monthly_contribution: null }));

const categories = [
  ['expense', 'Rent', '#2EE6FF'], ['expense', 'Groceries', '#3DDC97'], ['expense', 'Eating out', '#FFB547'],
  ['expense', 'Transport', '#8B5CFF'], ['expense', 'Subscriptions', '#6FA8FF'], ['expense', 'Health & fitness', '#45D6C4'],
  ['expense', 'Gear', '#C78BFF'], ['expense', 'Learning', '#9BD85B'], ['expense', 'Misc', '#9AA8B8'],
  ['income', 'Stipend', '#3DDC97'], ['income', 'Salary', '#2EE6FF'], ['income', 'Other', '#9AA8B8'],
].map(([kind, name, color], sort) => ({ key: `${kind}:${name}`, kind, name, color, sort, monthly_budget: null }));

// Protein and calories are per-serving estimates; Sid can edit them.
const quick_meals = [
  ['Masala omelette', 'breakfast', 20, 290, ['eggs', 'onion', 'tomato', 'green chili', 'coriander'], ['egg']],
  ['Boiled eggs', 'snack', 13, 155, ['eggs'], ['egg']],
  ['Egg bhurji with roti', 'breakfast', 25, 460, ['eggs', 'onion', 'tomato', 'spices', 'whole wheat roti'], ['egg']],
  ['Paneer bhurji', 'dinner', 24, 390, ['paneer', 'onion', 'tomato', 'bell pepper', 'spices'], ['vegetarian']],
  ['Dal + rice', 'lunch', 18, 480, ['lentils', 'rice', 'ghee', 'spices'], ['vegetarian']],
  ['Greek yogurt with fruit', 'breakfast', 20, 230, ['greek yogurt', 'berries', 'banana', 'honey'], ['vegetarian']],
  ['Sprouts salad', 'snack', 12, 190, ['moong sprouts', 'cucumber', 'tomato', 'onion', 'lemon'], ['vegetarian']],
  ['Tuna sandwich', 'lunch', 30, 420, ['tuna', 'whole wheat bread', 'yogurt', 'lettuce'], ['seafood']],
  ['Grilled salmon with rice', 'dinner', 38, 580, ['salmon', 'rice', 'broccoli', 'lemon'], ['seafood']],
  ['Shrimp stir-fry', 'dinner', 30, 400, ['shrimp', 'bell pepper', 'snap peas', 'soy sauce', 'rice'], ['seafood']],
  ['Protein shake', 'snack', 30, 240, ['whey protein', 'milk'], ['vegetarian']],
  ['Peanut butter toast', 'snack', 12, 330, ['whole wheat bread', 'peanut butter'], ['vegetarian']],
].map(([name, slot, protein_g, kcal, ingredients, tags]) => ({ key: name, name, slot, protein_g, kcal, ingredients, tags }));

const checklists = {
  gear: [
    'Broken-in waterproof hiking boots', 'Down jacket for below-freezing nights', 'Waterproof shell jacket and trousers',
    'Fleece or synthetic mid layer', 'Merino or synthetic base layers', 'Trekking trousers', 'Hiking socks and liner socks',
    'Warm hat, sun hat, and neck gaiter', 'Liner gloves and insulated gloves', 'Sleeping bag rated to about -18 °C / 0 °F',
    'Daypack, 30–35 L, with rain cover', 'Duffel bag for the porter', 'Trekking poles', 'Headlamp and spare batteries',
    'UV400 or category 3–4 sunglasses', 'High-SPF sunscreen and lip balm', 'Water bottles, 2–3 L in total', 'Water purification tablets or filter',
    'First-aid and blister kit', 'Power bank and travel adapter', 'Microspikes for icy sections',
  ],
  permits_booking: [
    'Check passport is valid for 6+ months past the trip', 'Compare and book a guide or trekking agency',
    'Confirm which permits are needed and who arranges them', 'Sagarmatha National Park entry permit', 'Khumbu Pasang Lhamu municipality permit',
    'Nepal tourist visa', 'Flights from Boston to Kathmandu', 'Flights to and from Lukla',
    'Travel insurance covering trekking to 5,600 m and helicopter evacuation', 'Request time off work',
    'Check re-entry documents if traveling on a US visa', 'Buffer days for Lukla weather delays', 'Cash in Nepali rupees for the trail',
  ],
  altitude_prep: [
    'See a travel clinic about altitude medicine and vaccinations', 'Learn the symptoms of AMS, HAPE, and HACE',
    'Pick an itinerary with rest days near Namche and Dingboche', 'Plan to sleep no more than about 500 m higher each night above 3,000 m',
    'Agree on descent and evacuation rules with the guide', 'Do a full-day hike with the loaded daypack', 'Do back-to-back long hiking days',
    'Practice drinking 3–4 L a day on long hikes', 'Plan egg, dal, and other vegetarian meals for the trail',
  ],
};
const checklist_items = Object.entries(checklists).flatMap(([list, labels]) => labels.map((label, sort) => (
  { key: `${list}:${label}`, list, label, done: false, due_on: null, notes: null, sort }
)));

const habits = [
  ['Morning meditation', 'sun', 'fitness_mind', false],
  ['Evening cleaning', 'moon', 'fitness_mind', false],
  ['2 applications or outreach messages', 'send', 'career', false],
  ['LeetCode / robotics practice 45 min', 'code', 'career', false],
  ['Protein target hit', 'protein', 'life_admin', false],
  ['3 L water', 'water', 'life_admin', false],
  ['Log expenses', 'wallet', 'life_admin', false],
  ['Sleep 7+ h', 'sleep', 'fitness_mind', false],
].map(([name, icon, goal_key, gated_by_offer], sort) => (
  { key: name, name, icon, goal_key, gated_by_offer, sort, schedule: 'daily', target_per_day: 1, active: true }
));

/** Seed rows by table. `key` is the natural key for the row's ID; only goals and savings_goals store it. */
export const SEED = {
  settings: [settings], goals, companies, races, treks, savings_goals, categories, quick_meals, checklist_items, habits,
};

const TABLES_WITH_KEY = new Set(['goals', 'savings_goals']);

/**
 * Build complete rows for a new account. The same user always gets the same IDs, so two
 * devices signing in for the first time cannot create duplicates.
 * @param {string} userId
 * @param {string} todayIso YYYY-MM-DD
 * @returns {Record<string, object[]>}
 */
export function buildSeed(userId, todayIso) {
  const stamp = `${todayIso}T00:00:00.000Z`;
  const base = { user_id: userId, created_at: stamp, updated_at: stamp, edited_at: stamp, deleted_at: null };
  const seed = {};
  for (const [table, rows] of Object.entries(SEED)) {
    seed[table] = rows.map(({ key, ...columns }) => {
      const naturalKey = table === 'settings' ? 'settings' : key ?? columns.name;
      const row = { id: deterministicId(userId, table, naturalKey), ...base, ...columns };
      if (TABLES_WITH_KEY.has(table)) row.key = key;
      if (table === 'goals') {
        const gated = GATE_DEFAULTS[key];
        Object.assign(row, { gated_by_offer: gated, status: gated ? 'sealed' : 'active', unlocked_at: null, progress_pct: 0 });
      }
      return row;
    });
  }
  return seed;
}
