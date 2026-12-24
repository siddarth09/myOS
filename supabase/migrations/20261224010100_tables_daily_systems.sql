-- Tables: fitness, mind, money, diet, habits, reviews (CLAUDE.md 4.6-4.10).

create table public.workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  kind text not null default 'gym' check (kind in ('gym', 'run', 'hike', 'mobility', 'other')),
  duration_min numeric check (duration_min >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index workouts_sync_idx on public.workouts (user_id, updated_at);

create table public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workout_id uuid not null,
  exercise text not null,
  set_no integer not null default 1 check (set_no >= 0),
  reps integer check (reps >= 0),
  weight_kg numeric check (weight_kg >= 0),
  rpe numeric check (rpe between 0 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (workout_id, user_id) references public.workouts (id, user_id) on delete cascade
);
create index workout_sets_sync_idx on public.workout_sets (user_id, updated_at);
create index workout_sets_workout_id_idx on public.workout_sets (workout_id, user_id);

create table public.body_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  weight_kg numeric check (weight_kg >= 0),
  waist_cm numeric check (waist_cm >= 0),
  chest_cm numeric check (chest_cm >= 0),
  arm_cm numeric check (arm_cm >= 0),
  thigh_cm numeric check (thigh_cm >= 0),
  resting_hr integer check (resting_hr between 0 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index body_metrics_sync_idx on public.body_metrics (user_id, updated_at);

create table public.meditation_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  kind text not null check (kind in ('morning_meditation', 'evening_cleaning', 'prayer')),
  minutes numeric check (minutes >= 0),
  quality smallint check (quality between 1 and 5),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index meditation_sessions_sync_idx on public.meditation_sessions (user_id, updated_at);

create table public.trainer_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  with_whom text,
  kind text not null default 'individual' check (kind in ('individual', 'group')),
  minutes numeric check (minutes >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index trainer_sessions_sync_idx on public.trainer_sessions (user_id, updated_at);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  body text,
  mood smallint check (mood between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index journal_entries_sync_idx on public.journal_entries (user_id, updated_at);

create table public.sleep_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  hours numeric check (hours between 0 and 24),
  quality smallint check (quality between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index sleep_logs_sync_idx on public.sleep_logs (user_id, updated_at);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('income', 'expense')),
  monthly_budget numeric check (monthly_budget >= 0),
  color text,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index categories_sync_idx on public.categories (user_id, updated_at);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  amount numeric not null check (amount >= 0),
  category_id uuid,
  kind text not null check (kind in ('income', 'expense')),
  note text,
  account text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete set null (category_id)
);
create index transactions_sync_idx on public.transactions (user_id, updated_at);
create index transactions_category_id_idx on public.transactions (category_id, user_id);

create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text,
  title text not null,
  target_amount numeric check (target_amount >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  start_funding_on date,
  monthly_contribution numeric check (monthly_contribution >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, key),
  unique (id, user_id)
);
create index savings_goals_sync_idx on public.savings_goals (user_id, updated_at);

create table public.savings_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  savings_goal_id uuid not null,
  date date not null,
  amount numeric not null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (savings_goal_id, user_id) references public.savings_goals (id, user_id) on delete cascade
);
create index savings_contributions_sync_idx on public.savings_contributions (user_id, updated_at);
create index savings_contributions_savings_goal_id_idx on public.savings_contributions (savings_goal_id, user_id);

create table public.quick_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  slot text check (slot in ('breakfast', 'lunch', 'dinner', 'snack')),
  protein_g numeric check (protein_g >= 0),
  kcal numeric check (kcal >= 0),
  ingredients text[] not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index quick_meals_sync_idx on public.quick_meals (user_id, updated_at);

create table public.meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  slot text not null check (slot in ('breakfast', 'lunch', 'dinner', 'snack')),
  description text,
  protein_g numeric check (protein_g >= 0),
  kcal numeric check (kcal >= 0),
  quick_meal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (quick_meal_id, user_id) references public.quick_meals (id, user_id) on delete set null (quick_meal_id)
);
create index meals_sync_idx on public.meals (user_id, updated_at);
create index meals_quick_meal_id_idx on public.meals (quick_meal_id, user_id);

create table public.water_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  ml integer not null check (ml >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index water_logs_sync_idx on public.water_logs (user_id, updated_at);

create table public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  icon text,
  goal_key text check (goal_key in ('career', 'bike', 'half_marathon', 'ebc', 'fitness_mind', 'life_admin')),
  schedule jsonb not null default '"daily"' check (
    schedule in ('"daily"', '"weekdays"') or coalesce(jsonb_typeof(schedule -> 'days') = 'array', false)
  ),
  target_per_day integer not null default 1 check (target_per_day >= 1),
  active boolean not null default true,
  gated_by_offer boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index habits_sync_idx on public.habits (user_id, updated_at);

create table public.habit_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  habit_id uuid not null,
  date date not null,
  count integer not null default 1 check (count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (habit_id, date),
  foreign key (habit_id, user_id) references public.habits (id, user_id) on delete cascade
);
create index habit_checks_sync_idx on public.habit_checks (user_id, updated_at);
create index habit_checks_habit_id_idx on public.habit_checks (habit_id, user_id);

create table public.daily_scores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  score numeric not null check (score between 0 and 100),
  breakdown jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, date)
);
create index daily_scores_sync_idx on public.daily_scores (user_id, updated_at);

create table public.weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  score numeric check (score between 0 and 100),
  wins text,
  misses text,
  next_week text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, week_start)
);
create index weekly_reviews_sync_idx on public.weekly_reviews (user_id, updated_at);
