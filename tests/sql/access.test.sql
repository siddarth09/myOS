-- Row level security, grants, and cross-user references, on every table.
-- 35 synced tables, plus health_connections, which holds API keys and is for the server alone.
select test.eq(count(*)::int, 36, 'all 36 tables exist') from pg_tables where schemaname = 'public';
select test.eq(count(*)::int, 0, 'every table has RLS on') from pg_class c
  where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity;
select test.eq(count(*)::int, 35, 'one policy per synced table') from pg_policies where schemaname = 'public' and tablename <> 'health_connections';
select test.eq(count(*)::int, 35, 'every synced table is in the realtime publication') from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'public';
select test.eq(count(*)::int, 0, 'anon has no table privilege of any kind') from pg_tables t,
  unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
  where schemaname = 'public' and has_table_privilege('anon', format('public.%I', tablename), p);
select test.eq(count(*)::int, 0, 'authenticated has only select, insert, update') from pg_tables t,
  unnest(array['delete', 'truncate', 'references', 'trigger']) p
  where schemaname = 'public' and has_table_privilege('authenticated', format('public.%I', tablename), p);
select test.eq(count(*)::int, 0, 'anon can execute no app function') from pg_proc
  where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and has_function_privilege('anon', oid, 'execute');
select test.eq(count(*)::int, 0, 'no function is security definer or lacks a fixed search_path') from pg_proc
  where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
    and (prosecdef or not coalesce('search_path=""' = any (proconfig), false));

select test.eq(count(*)::int, 0, 'health_connections has no policy') from pg_policies where tablename = 'health_connections';
select test.eq(count(*)::int, 0, 'health_connections is not broadcast') from pg_publication_tables where tablename = 'health_connections';
insert into public.health_connections (user_id, provider, secret) values ('aaaaaaaa-0000-4000-8000-000000000001', 'hevy', '{"api_key":"k"}');

select test.login('a');
select test.fails('select * from public.health_connections', '42501', 'not even the owner can read a stored key');
select test.fails($$insert into public.health_connections (user_id, provider) values ('aaaaaaaa-0000-4000-8000-000000000001', 'google_health')$$, '42501', 'the client cannot store a key');
select test.fails($$update public.health_connections set secret = '{}'$$, '42501', 'the client cannot change a key');
select test.seed();
insert into public.companies (id, name) values ('c0000000-0000-4000-8000-000000000001', 'A Robotics');
insert into public.applications (id, company_id) values ('c0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001');
insert into public.offers (id, company) values ('c0000000-0000-4000-8000-000000000003', 'A Robotics');

select test.login('b');
do $$
declare t text; n int;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'health_connections' loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'not ok - b reads % rows of %', n, t; end if;
    execute format('update public.%I set deleted_at = now()', t);
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'not ok - b updates % rows of %', n, t; end if;
  end loop;
  raise notice 'ok - b reads and updates no row of any synced table';
end $$;
select test.fails($$insert into public.companies (user_id, name) values ('aaaaaaaa-0000-4000-8000-000000000001', 'X')$$, '42501', 'b cannot insert as a');
select test.fails($$insert into public.companies (id, name) values ('c0000000-0000-4000-8000-000000000001', 'Taken')
  on conflict (id) do update set name = excluded.name$$, '42501', 'b cannot upsert over a''s row');
select test.fails($$insert into public.applications (company_id) values ('c0000000-0000-4000-8000-000000000001')$$, '23503', 'b cannot reference a''s company');
select test.fails($$insert into public.application_events (application_id, status_to) values ('c0000000-0000-4000-8000-000000000002', 'screen')$$, '23503', 'b cannot reference a''s application');
select test.fails($$select public.confirm_offer('{"id":"c0000000-0000-4000-8000-000000000003","company":"Taken"}')$$, '42501', 'b cannot confirm a''s offer');
select public.revoke_offer('c0000000-0000-4000-8000-000000000003');
insert into public.settings default values;
select test.eq(public.gate_open(), false, 'b''s gate is b''s own');
insert into public.companies (name) values ('B Robotics');
update public.companies set user_id = 'aaaaaaaa-0000-4000-8000-000000000001', created_at = '2000-01-01';
select test.eq((select count(*)::int from public.companies where user_id = 'bbbbbbbb-0000-4000-8000-000000000002' and created_at > '2020-01-01'), 1,
  'user_id and created_at cannot change');
select test.fails('delete from public.companies', '42501', 'hard delete is refused');

select test.login('anon');
do $$
declare t text;
begin
  foreach t in array array['health_connections', 'settings', 'offers', 'journal_entries', 'transactions'] loop
    perform test.fails(format('select * from public.%I', t), '42501', 'anon cannot read ' || t);
  end loop;
end $$;
select test.fails($$insert into public.companies (user_id, name) values ('aaaaaaaa-0000-4000-8000-000000000001', 'X')$$, '42501', 'anon cannot insert');
select test.fails('select public.gate_open()', '42501', 'anon cannot call gate_open');
select test.fails($$select public.seed_user('{}')$$, '42501', 'anon cannot call seed_user');

select test.login('a');
select test.eq((select name from public.companies), 'A Robotics', 'a''s row is untouched');
select test.eq((select revoked_at from public.offers), null::timestamptz, 'a''s offer is untouched');

reset role;
delete from auth.users where email = 'sql-test-a@example.com';
select test.eq((select count(*)::int from public.applications where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'deleting the account removes its rows');
