-- Everything else Google Health knows: details of each activity, and one row of daily signals per day.

-- Every walk is a workout now, so it gets its own kind.
alter table public.workouts drop constraint workouts_kind_check;
alter table public.workouts add constraint workouts_kind_check check (kind in ('gym', 'run', 'walk', 'hike', 'mobility', 'other'));

-- Measured by the watch or phone. Null for workouts logged by hand.
alter table public.workouts add column activity text;             -- the provider's own type, e.g. STAIRCLIMBER
alter table public.workouts add column distance_km numeric check (distance_km >= 0);
alter table public.workouts add column avg_hr integer check (avg_hr > 0);
alter table public.workouts add column max_hr integer check (max_hr > 0);
alter table public.workouts add column kcal numeric check (kcal >= 0);
alter table public.workouts add column elevation_m numeric check (elevation_m >= 0);
alter table public.workouts add column zone_min integer check (zone_min >= 0);

create table public.health_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  source text check (source in ('hevy', 'google_health')),
  -- The whole day, workouts included.
  distance_km numeric check (distance_km >= 0),
  floors integer check (floors >= 0),
  elevation_m numeric check (elevation_m >= 0),
  active_zone_min integer check (active_zone_min >= 0),
  light_min integer check (light_min >= 0),
  moderate_min integer check (moderate_min >= 0),
  vigorous_min integer check (vigorous_min >= 0),
  active_kcal numeric check (active_kcal >= 0),
  total_kcal numeric check (total_kcal >= 0),
  zone_light_min integer check (zone_light_min >= 0),
  zone_moderate_min integer check (zone_moderate_min >= 0),
  zone_vigorous_min integer check (zone_vigorous_min >= 0),
  zone_peak_min integer check (zone_peak_min >= 0),
  -- The night before, against the day he woke up.
  hrv_ms numeric check (hrv_ms >= 0),
  hrv_deep_ms numeric check (hrv_deep_ms >= 0),
  spo2_pct numeric check (spo2_pct between 0 and 100),
  spo2_low_pct numeric check (spo2_low_pct between 0 and 100),
  respiratory_rate numeric check (respiratory_rate >= 0),
  skin_temp_delta_c numeric,
  sleep_deep_min integer check (sleep_deep_min >= 0),
  sleep_rem_min integer check (sleep_rem_min >= 0),
  sleep_light_min integer check (sleep_light_min >= 0),
  sleep_awake_min integer check (sleep_awake_min >= 0),
  sleep_in_bed_min integer check (sleep_in_bed_min >= 0),
  -- Fitness and body.
  vo2_max numeric check (vo2_max >= 0),
  run_vo2_max numeric check (run_vo2_max >= 0),
  body_fat_pct numeric check (body_fat_pct between 0 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, date)
);
create index health_days_sync_idx on public.health_days (user_id, updated_at);
create trigger t10_write before insert or update on public.health_days for each row execute function private.before_write();
alter table public.health_days enable row level security;
create policy owner_all on public.health_days for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update on public.health_days to authenticated;
grant all on public.health_days to service_role;
alter publication supabase_realtime add table public.health_days;
