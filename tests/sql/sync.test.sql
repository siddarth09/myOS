-- The write trigger: last edit wins, server-set updated_at, generated columns.
select test.login('a');
insert into public.companies (id, name, edited_at, updated_at) values
  ('c0000000-0000-4000-8000-000000000001', 'first', '2026-01-02T00:00:00Z', '2000-01-01');
select test.ok(updated_at > now() - interval '1 minute', 'updated_at is server time on insert') from public.companies;
create temp table before as select updated_at from public.companies;

-- What a PostgREST upsert of a full row runs.
prepare push(text, timestamptz) as
  insert into public.companies (id, name, edited_at) values ('c0000000-0000-4000-8000-000000000001', $1, $2)
  on conflict (id) do update set name = excluded.name, edited_at = excluded.edited_at;

execute push('stale', '2026-01-01T00:00:00Z');
select test.eq(name, 'first', 'an older edit loses') from public.companies;
select test.eq(edited_at, '2026-01-02T00:00:00Z'::timestamptz, 'an older edit leaves edited_at') from public.companies;
select test.ok(updated_at > (select updated_at from before), 'an older edit still bumps updated_at') from public.companies;

execute push('newer', '2026-01-03T00:00:00Z');
select test.eq(name, 'newer', 'a newer edit wins') from public.companies;
execute push('same', '2026-01-03T00:00:00Z');
select test.eq(name, 'same', 'an equal edit applies') from public.companies;

execute push('future', now() + interval '1 year');
select test.ok(name = 'future' and edited_at <= clock_timestamp(), 'a future edited_at is clamped to now') from public.companies;
select pg_sleep(0.01);
execute push('after', clock_timestamp());
select test.eq(name, 'after', 'a device with a fast clock cannot lock a row') from public.companies;

insert into public.companies (name, created_at, edited_at) values ('nulls', null, null);
select test.ok(created_at is not null and edited_at is not null, 'null timestamps are filled in') from public.companies where name = 'nulls';

select public.seed_user('{"settings":[{"manual_unlock":true}]}');
insert into public.runs (id, date, distance_km, duration_s) values
  ('d0000000-0000-4000-8000-000000000001', '2027-03-01', 10, 3300),
  ('d0000000-0000-4000-8000-000000000002', '2027-03-02', 0, 3300),
  ('d0000000-0000-4000-8000-000000000003', '2027-03-03', null, 3300),
  ('d0000000-0000-4000-8000-000000000004', '2027-03-04', 5, null);
select test.eq(array_agg(pace_s_per_km order by date), array[330.0, null, null, null]::numeric[], 'pace is generated and null-safe') from public.runs;
insert into public.runs (id, date, distance_km, duration_s) values ('d0000000-0000-4000-8000-000000000001', '2027-03-01', 10, 3000)
  on conflict (id) do update set distance_km = excluded.distance_km, duration_s = excluded.duration_s, edited_at = clock_timestamp();
select test.eq(pace_s_per_km, 300.0, 'pace follows an upsert that omits it') from public.runs where date = '2027-03-01';

insert into public.gate_events (id, event) values ('e0000000-0000-4000-8000-000000000001', 'manual_unlock_on');
insert into public.gate_events (id, event) values ('e0000000-0000-4000-8000-000000000001', 'manual_unlock_off')
  on conflict (id) do update set event = excluded.event, deleted_at = now();
select test.ok(event = 'manual_unlock_on' and deleted_at is null, 'gate events cannot be rewritten') from public.gate_events;

insert into public.habits (name, schedule) values ('a', '"daily"'), ('b', '"weekdays"'), ('c', '{"days":[1,3]}');
select test.fails($$insert into public.habits (name, schedule) values ('d', '"hourly"')$$, '23514', 'unknown schedule is refused');
select test.fails($$insert into public.habits (name, schedule) values ('d', '{"foo":1}')$$, '23514', 'malformed schedule is refused');
select test.fails($$insert into public.sleep_logs (date, quality) values ('2027-01-01', 6)$$, '23514', 'rating over 5 is refused');
select test.fails($$insert into public.weekly_reviews (week_start) values ('2027-01-05')$$, '23514', 'week_start must be a Monday');
select test.fails($$update public.settings set timezone = 'Mars/Olympus', edited_at = now()$$, '22023', 'unknown timezone is refused');
