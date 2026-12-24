/** Meal slots, shared by the Diet view and quick log. */
export const SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snack', 'Snack']];
export const slotOptions = SLOTS.map(([value, label]) => ({ value, label }));
export const slotLabel = (slot) => SLOTS.find(([value]) => value === slot)?.[1] ?? slot;

/** The meal it probably is, by the clock. */
export function slotNow(hour = new Date().getHours()) {
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  return hour < 18 ? 'snack' : 'dinner';
}
