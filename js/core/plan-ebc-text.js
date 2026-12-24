/** Session descriptions for the Everest Base Camp plan. Boston, no car: every place named is reachable by transit. */
import { weekday } from '../util/dates.js';

const hours = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
};

// The MBTA lists route 716 for weekdays and Saturdays only, so Sunday hikes go to the Fells by subway.
const BLUE_HILLS = 'Blue Hills: Red Line to Ashmont, trolley to Mattapan, then the 716 bus toward Canton (check the timetable both ways).';
const FELLS = 'Middlesex Fells: Orange Line to Oak Grove, then walk about 15 min west to the reservation and pick up the Rock Circuit Trail.';
/** The Rock Circuit is a bit over 4 miles, so longer hikes need more than one lap. */
const LONG_HIKE_MIN = 150;
const place = (date, minutes) => (weekday(date) === 0
  ? FELLS + (minutes > LONG_HIKE_MIN ? ' One lap is about 4 miles; repeat it or add other trails to fill the time.' : '')
  : BLUE_HILLS);
const TREADMILL = 'Bad weather: treadmill at 10–15% incline with the same pack, 90 min at most.';

const CARDIO = [
  'Brisk walk, bike or easy jog. You should be able to talk the whole time.',
  'Treadmill walk at 8–12% incline, steady breathing, hands off the rails.',
  'Bike, swim or rowing machine at an easy, steady effort.',
];
const STRENGTH = [
  'Squats, step-ups, Romanian deadlifts, rows and planks. 3 sets each, stop 2 reps short of failure.',
  'Split squats, slow step-downs, hip hinges, overhead press and side planks. 3 sets each. Step-downs protect the knees on descents.',
];
const STAIRS = [
  'Stairwell in a tall building: climb steadily, walk down gently.',
  'Harvard Stadium steps if they are open to the public, otherwise a stairwell. Steady climbing, no running.',
  'Stair machine at a pace you could hold for an hour, or a stairwell.',
];

/**
 * @param {string} tag which text to use
 * @param {{ target: object, week: number, date: string, withHalf: boolean, easier: boolean, phase: string }} context
 */
export function describe(tag, { target, week, date, withHalf, easier, phase }) {
  const pick = (list) => list[week % list.length];
  const lighter = easier && phase !== 'taper' ? ' Lighter week on purpose.' : '';
  const load = `${hours(target.minutes ?? 0)} with ${target.pack_kg} kg`;
  switch (tag) {
    case 'cardio':
      return pick(CARDIO) + lighter;
    case 'longCardio':
      return `Longer easy session: walk hilly streets, the Emerald Necklace or the Arboretum without stopping for long.${lighter}`;
    case 'strength':
      return pick(STRENGTH) + (withHalf ? ' This week\'s runs cover your cardio.' : '') + lighter;
    case 'lightStrength':
      return 'Core, hips, back and shoulders only. Keep the legs fresh for tomorrow\'s long run.';
    case 'stairs':
      return `${pick(STAIRS)} About ${target.floors} floors with ${target.pack_kg} kg.${lighter}`;
    case 'shortStairs':
      return `Short stair climb, no pack, about ${target.floors} floors. Just keep the legs awake.`;
    case 'hike':
      return `Hike ${load}, in your trek boots. ${place(date, target.minutes)} ${TREADMILL}${lighter}`;
    case 'raceTaperHike':
      return `Short hike, ${load}, because your half marathon is close. ${place(date, target.minutes)} Skip it if your legs feel heavy.`;
    case 'pairFirst':
      return `Back-to-back, day 1: hike ${load}. ${place(date, target.minutes)} Eat and sleep well tonight; you go again tomorrow.`;
    case 'pairSecond':
      return `Back-to-back, day 2: hike ${load} on tired legs. ${place(date, target.minutes)} Slow is right.`;
    case 'pairAfterRun':
      return `Back-to-back, day 2: yesterday's long run was day 1. Hike ${load}, slowly. ${place(date, target.minutes)} Cut it short if anything hurts.`;
    case 'pairBeforeRun':
      return `Back-to-back, day 1: tomorrow's long run is day 2. Hike ${load}, easy effort. ${place(date, target.minutes)}`;
    case 'walk':
      return 'Taper: easy walk in your trek boots, no pack. Check for hot spots on your feet.';
    case 'recoveryWalk':
      return 'Easy walk to recover from the race. No pack, no hills.';
    case 'packing':
      return 'Rest. Pack, check documents and medication, sleep well.';
    default:
      return 'Rest day. Gentle stretching or a short walk is fine.';
  }
}
