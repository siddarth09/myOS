-- A monthly spending cap, the "gone cold" rule for applications, and data imported from Hevy and Google Health.

alter table public.settings add column monthly_cap numeric check (monthly_cap >= 0);
alter table public.settings add column cold_after_days integer not null default 21 check (cold_after_days between 1 and 365);

-- Imported rows carry where they came from. Hand-logged rows leave these null.
alter table public.workouts add column source text check (source in ('hevy', 'google_health'));
alter table public.workouts add column external_id text;
alter table public.workouts add column started_at timestamptz;
alter table public.sleep_logs add column source text check (source in ('hevy', 'google_health'));
alter table public.sleep_logs add column external_id text;
alter table public.body_metrics add column source text check (source in ('hevy', 'google_health'));
alter table public.body_metrics add column external_id text;
create unique index workouts_external_idx on public.workouts (user_id, source, external_id);
create unique index sleep_logs_external_idx on public.sleep_logs (user_id, source, external_id);
create unique index body_metrics_external_idx on public.body_metrics (user_id, source, external_id);

create table public.step_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  steps integer not null check (steps >= 0),
  source text check (source in ('hevy', 'google_health')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, date)
);
create index step_logs_sync_idx on public.step_logs (user_id, updated_at);
create trigger t10_write before insert or update on public.step_logs for each row execute function private.before_write();
alter table public.step_logs enable row level security;
create policy owner_all on public.step_logs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update on public.step_logs to authenticated;
grant all on public.step_logs to service_role;
alter publication supabase_realtime add table public.step_logs;

-- API keys and refresh tokens. Only the Edge Functions (service_role) can read this table: it has no
-- policy and no grant for signed-in users, so the app itself can never see a stored key.
create table public.health_connections (
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('hevy', 'google_health')),
  secret jsonb not null default '{}',
  cursor jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'connected', 'error')),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.health_connections enable row level security;
revoke all on public.health_connections from anon, authenticated;
grant all on public.health_connections to service_role;
