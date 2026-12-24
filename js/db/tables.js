/** Every synced table, in foreign-key order: parents are always pushed before children. */
export const TABLES = [
  'settings', 'goals', 'companies', 'applications', 'application_events', 'offers', 'gate_events', 'outreach',
  'bikes', 'bike_purchase', 'races', 'run_plan_sessions', 'runs', 'treks', 'trek_plan_sessions', 'checklist_items',
  'workouts', 'workout_sets', 'body_metrics', 'meditation_sessions', 'trainer_sessions', 'journal_entries', 'sleep_logs', 'step_logs', 'health_days',
  'categories', 'transactions', 'savings_goals', 'savings_contributions', 'quick_meals', 'meals', 'water_logs',
  'habits', 'habit_checks', 'daily_scores', 'weekly_reviews',
];

/** Tables a database may not have yet, because the site can be updated before the migration runs. Reading one early is not an error. */
export const NEW_TABLES = ['health_days'];

/** Tables whose inserts are refused while the gate is sealed. savings_contributions is gated for bike and ebc only. */
export const GATED_TABLES = ['runs', 'run_plan_sessions', 'trek_plan_sessions', 'bike_purchase', 'savings_contributions'];
