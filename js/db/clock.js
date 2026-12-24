/** Today in the user's timezone, answered synchronously from a cached setting. */
import { today as dayIn } from '../util/dates.js';

let timezone;

/** Refresh the cached timezone from settings. */
export async function loadTimezone(db) {
  const [settings] = await db.settings.toArray();
  timezone = settings?.timezone;
}

export function today() {
  try {
    return dayIn(timezone);
  } catch {
    return dayIn(); // an unknown timezone name
  }
}
