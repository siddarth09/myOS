-- seed_user: inserts the client's first-sign-in rows, { table: row[] }, in one transaction.
-- Existing rows always win, so a second device or a retry changes nothing.

create function public.seed_user(p_seed jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  -- Foreign-key order, as in js/db/tables.js.
  v_tables constant text[] := array[
    'settings', 'goals', 'companies', 'applications', 'application_events', 'offers', 'gate_events', 'outreach',
    'bikes', 'bike_purchase', 'races', 'run_plan_sessions', 'runs', 'treks', 'trek_plan_sessions', 'checklist_items',
    'workouts', 'workout_sets', 'body_metrics', 'meditation_sessions', 'trainer_sessions', 'journal_entries', 'sleep_logs',
    'categories', 'transactions', 'savings_goals', 'savings_contributions', 'quick_meals', 'meals', 'water_logs',
    'habits', 'habit_checks', 'daily_scores', 'weekly_reviews'
  ];
  v_table text;
  v_unknown text;
  v_columns text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if p_seed is null or jsonb_typeof(p_seed) <> 'object' then
    raise exception 'seed_user needs an object of table names to rows.' using errcode = '22023';
  end if;
  select key into v_unknown from jsonb_object_keys(p_seed) as key where key <> all (v_tables) limit 1;
  if found then
    raise exception 'seed_user: unknown table "%".', v_unknown using errcode = '22023';
  end if;

  foreach v_table in array v_tables loop
    continue when jsonb_array_length(coalesce(p_seed -> v_table, '[]')) = 0;

    -- Only the columns present in the rows, so omitted ones keep their defaults.
    with keys as (
      select distinct k from jsonb_array_elements(p_seed -> v_table) as r, jsonb_object_keys(r) as k
    ), cols as (
      select k, a.attname, a.attgenerated
      from keys left join pg_catalog.pg_attribute a
        on a.attrelid = format('public.%I', v_table)::regclass and a.attname = k and a.attnum > 0 and not a.attisdropped
    )
    select min(k) filter (where attname is null), string_agg(format('%I', k), ', ') filter (where attgenerated = '')
    into v_unknown, v_columns
    from cols;
    if v_unknown is not null then
      raise exception 'seed_user: unknown column "%" in "%".', v_unknown, v_table using errcode = '22023';
    end if;

    execute format(
      'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_recordset(null::public.%1$I, $1) on conflict do nothing',
      v_table, v_columns) using p_seed -> v_table;
  end loop;
end $$;
