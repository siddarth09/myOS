/**
 * Route table: hash name, view module, page title, nav icon, and the goal that gates it.
 * One list drives the router, sidebar, tab bar and hub pages.
 */
export const ROUTES = {
  dashboard: { title: 'Today', icon: 'today', module: 'dashboard' },
  career: { title: 'Career', icon: 'career', module: 'career', goal: 'career' },
  train: { title: 'Train', icon: 'train', module: 'train' },
  half: { title: 'Half marathon', icon: 'half', module: 'half', goal: 'half_marathon' },
  ebc: { title: 'Everest Base Camp', icon: 'ebc', module: 'ebc', goal: 'ebc' },
  fitness: { title: 'Fitness', icon: 'fitness', module: 'fitness', goal: 'fitness_mind' },
  mind: { title: 'Mind', icon: 'mind', module: 'mind', goal: 'fitness_mind' },
  money: { title: 'Money', icon: 'money', module: 'money', goal: 'life_admin' },
  diet: { title: 'Diet', icon: 'diet', module: 'diet', goal: 'life_admin' },
  habits: { title: 'Habits', icon: 'habits', module: 'habits' },
  bike: { title: 'Bike', icon: 'bike', module: 'bike', goal: 'bike' },
  review: { title: 'Weekly review', icon: 'review', module: 'review' },
  settings: { title: 'Settings', icon: 'settings', module: 'settings' },
  offer: { title: 'Drop offer letter', icon: 'offer', module: 'offer-drop' },
  more: { title: 'More', icon: 'more', module: 'more' },
};

/** Where each goal's ring or sealed card leads. */
export const GOAL_ROUTES = {
  career: 'career',
  bike: 'bike',
  half_marathon: 'half',
  ebc: 'ebc',
  fitness_mind: 'fitness',
  life_admin: 'money',
};

/** Short names for tight spots such as the goal cluster. */
export const GOAL_SHORT = {
  career: 'Career',
  bike: 'Bike',
  half_marathon: 'Half marathon',
  ebc: 'Everest',
  fitness_mind: 'Fitness and mind',
  life_admin: 'Life admin',
};

/** Violet marks mind and the offer; every other goal is cyan. */
export const goalColor = (goalKey) => (goalKey === 'fitness_mind' ? 'violet' : 'cyan');
