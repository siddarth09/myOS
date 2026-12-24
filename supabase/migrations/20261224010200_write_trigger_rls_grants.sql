-- Behaviour shared by every table: the write trigger, row level security, grants, realtime.

-- Internal helpers live here. The Data API does not expose this schema.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- Last edit wins (CONTRACTS.md 1.1). updated_at is server time and drives delta pulls; edited_at is
-- the client's edit time and decides conflicts.
create function private.before_write() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, v_now);
    new.edited_at := least(coalesce(new.edited_at, v_now), v_now);
  else
    new.edited_at := least(coalesce(new.edited_at, old.edited_at), v_now);
    if new.edited_at < old.edited_at then
      -- A stale edit. Keep the stored row, but bump updated_at so the sender pulls it.
      new := old;
    end if;
    new.id := old.id;
    new.user_id := old.user_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := v_now;
  return new;
end $$;

-- gate_events is append-only. A repeated upsert (a retry, or an import) must still succeed, so it
-- changes nothing instead of raising.
create function private.keep_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  new := old;
  new.updated_at := clock_timestamp();
  return new;
end $$;

-- Hosted projects may grant new public tables to the API roles by default. Start from nothing.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
revoke all on all tables in schema public from anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'settings', 'goals', 'companies', 'applications', 'application_events', 'offers', 'gate_events', 'outreach',
    'bikes', 'bike_purchase', 'races', 'run_plan_sessions', 'runs', 'treks', 'trek_plan_sessions', 'checklist_items',
    'workouts', 'workout_sets', 'body_metrics', 'meditation_sessions', 'trainer_sessions', 'journal_entries', 'sleep_logs',
    'categories', 'transactions', 'savings_goals', 'savings_contributions', 'quick_meals', 'meals', 'water_logs',
    'habits', 'habit_checks', 'daily_scores', 'weekly_reviews'
  ] loop
    -- Same-event triggers fire in name order: t10 write, t20 gate or event, t30 diet.
    execute format(
      'create trigger t10_write before insert or update on public.%I
         for each row execute function private.before_write()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    -- No delete: rows are soft-deleted so that the deletion reaches the other device.
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;

create trigger t20_keep_event before update on public.gate_events
  for each row execute function private.keep_event();
