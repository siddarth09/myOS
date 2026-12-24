-- Tables: core, career, bike, half marathon, Everest Base Camp (CLAUDE.md 4.1-4.5).
--
-- Foreign keys are composite, (parent_id, user_id) -> parent (id, user_id), so no row can point at
-- another user's row. Rows are soft-deleted, so the delete actions only matter when an account is
-- removed. Optional links become null; required ones cascade.

create table public.settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  display_name text,
  timezone text not null default 'America/New_York' check ((created_at at time zone timezone) is not null),
  units text not null default 'km' check (units in ('km', 'mi')),
  protein_target_g integer not null default 110 check (protein_target_g >= 0),
  water_target_ml integer not null default 3000 check (water_target_ml >= 0),
  weekly_app_target integer not null default 10 check (weekly_app_target >= 0),
  weekly_outreach_target integer not null default 5 check (weekly_outreach_target >= 0),
  base_weekly_km numeric not null default 15 check (base_weekly_km >= 0),
  long_run_km numeric not null default 8 check (long_run_km >= 0),
  manual_unlock boolean not null default false,
  ai_extraction boolean not null default false,
  theme_accent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id)
);
create index settings_sync_idx on public.settings (user_id, updated_at);

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (key in ('career', 'bike', 'half_marathon', 'ebc', 'fitness_mind', 'life_admin')),
  title text not null,
  description text,
  gated_by_offer boolean not null default true,
  status text not null default 'sealed' check (status in ('sealed', 'active', 'done', 'paused')),
  target_date date,
  unlocked_at timestamptz,
  progress_pct numeric not null default 0 check (progress_pct between 0 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, key)
);
create index goals_sync_idx on public.goals (user_id, updated_at);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  website text,
  tier smallint not null default 2 check (tier between 1 and 3),
  is_humanoid boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index companies_sync_idx on public.companies (user_id, updated_at);

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  company_id uuid,
  role text,
  link text,
  status text not null default 'applied' check (status in ('applied', 'screen', 'interview', 'offer', 'rejected', 'withdrawn')),
  applied_on date,
  last_contact_on date,
  next_follow_up_on date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id),
  foreign key (company_id, user_id) references public.companies (id, user_id) on delete set null (company_id)
);
create index applications_sync_idx on public.applications (user_id, updated_at);
create index applications_company_id_idx on public.applications (company_id, user_id);

create table public.application_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  application_id uuid not null,
  status_from text check (status_from in ('applied', 'screen', 'interview', 'offer', 'rejected', 'withdrawn')),
  status_to text not null check (status_to in ('applied', 'screen', 'interview', 'offer', 'rejected', 'withdrawn')),
  happened_on date not null default current_date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (application_id, user_id) references public.applications (id, user_id) on delete cascade
);
create index application_events_sync_idx on public.application_events (user_id, updated_at);
create index application_events_application_id_idx on public.application_events (application_id, user_id);

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  company text,
  role text,
  start_date date,
  salary_amount numeric check (salary_amount >= 0),
  salary_period text check (salary_period in ('year', 'month', 'hour')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  letter_path text,
  extracted jsonb,
  extraction_method text check (extraction_method in ('pdfjs-heuristic', 'ai', 'manual')),
  confirmed_at timestamptz,
  revoked_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index offers_sync_idx on public.offers (user_id, updated_at);

create table public.gate_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  event text not null check (event in ('offer_confirmed', 'offer_revoked', 'manual_unlock_on', 'manual_unlock_off')),
  offer_id uuid,
  payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (offer_id, user_id) references public.offers (id, user_id) on delete set null (offer_id)
);
create index gate_events_sync_idx on public.gate_events (user_id, updated_at);
create index gate_events_offer_id_idx on public.gate_events (offer_id, user_id);

create table public.outreach (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  person text not null,
  company_id uuid,
  channel text check (channel in ('linkedin', 'email', 'referral', 'event')),
  sent_on date,
  replied boolean not null default false,
  follow_up_on date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (company_id, user_id) references public.companies (id, user_id) on delete set null (company_id)
);
create index outreach_sync_idx on public.outreach (user_id, updated_at);
create index outreach_company_id_idx on public.outreach (company_id, user_id);

create table public.bikes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  model text not null,
  brand text,
  type text,
  price numeric check (price >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  pros text[] not null default '{}',
  cons text[] not null default '{}',
  test_ride_notes text,
  rating smallint check (rating between 1 and 5),
  link text,
  shortlisted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index bikes_sync_idx on public.bikes (user_id, updated_at);

create table public.bike_purchase (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  bike_id uuid,
  purchased_on date,
  price_paid numeric check (price_paid >= 0),
  purchased_at_shop text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (bike_id, user_id) references public.bikes (id, user_id) on delete set null (bike_id)
);
create index bike_purchase_sync_idx on public.bike_purchase (user_id, updated_at);
create index bike_purchase_bike_id_idx on public.bike_purchase (bike_id, user_id);

create table public.races (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null default 'BAA Half Marathon',
  race_date date not null default '2027-11-07',
  goal_time_s integer check (goal_time_s > 0),
  kind text not null default 'half' check (kind in ('half')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index races_sync_idx on public.races (user_id, updated_at);

create table public.run_plan_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  race_id uuid not null,
  date date not null,
  week_no integer not null,
  kind text not null check (kind in ('easy', 'long', 'tempo', 'intervals', 'rest', 'cross', 'race')),
  target_km numeric check (target_km >= 0),
  target_pace_s_per_km numeric check (target_pace_s_per_km > 0),
  description text,
  -- No foreign key: it would be circular with runs.plan_session_id.
  completed_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id),
  foreign key (race_id, user_id) references public.races (id, user_id) on delete cascade
);
create index run_plan_sessions_sync_idx on public.run_plan_sessions (user_id, updated_at);
create index run_plan_sessions_race_id_idx on public.run_plan_sessions (race_id, user_id);

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  distance_km numeric check (distance_km >= 0),
  duration_s integer check (duration_s >= 0),
  pace_s_per_km numeric generated always as (
    case when distance_km > 0 then round(duration_s / distance_km, 1) end
  ) stored,
  effort smallint check (effort between 1 and 10),
  kind text,
  notes text,
  plan_session_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (plan_session_id, user_id) references public.run_plan_sessions (id, user_id) on delete set null (plan_session_id)
);
create index runs_sync_idx on public.runs (user_id, updated_at);
create index runs_plan_session_id_idx on public.runs (plan_session_id, user_id);

create table public.treks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null default 'Everest Base Camp',
  window_start date not null default '2027-10-01',
  window_end date not null default '2027-11-30',
  planned_start date,
  budget_target numeric check (budget_target >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (window_end >= window_start),
  unique (id, user_id)
);
create index treks_sync_idx on public.treks (user_id, updated_at);

create table public.trek_plan_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  trek_id uuid not null,
  date date not null,
  week_no integer not null,
  kind text not null check (kind in ('stairs', 'weighted_hike', 'cardio_base', 'strength', 'back_to_back', 'rest')),
  target jsonb,
  description text,
  completed boolean not null default false,
  actual jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (trek_id, user_id) references public.treks (id, user_id) on delete cascade
);
create index trek_plan_sessions_sync_idx on public.trek_plan_sessions (user_id, updated_at);
create index trek_plan_sessions_trek_id_idx on public.trek_plan_sessions (trek_id, user_id);

create table public.checklist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  list text not null check (list in ('gear', 'permits_booking', 'altitude_prep')),
  label text not null,
  done boolean not null default false,
  due_on date,
  notes text,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index checklist_items_sync_idx on public.checklist_items (user_id, updated_at);
