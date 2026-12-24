-- Shared by every test file. Everything here is rolled back with the test.
create schema test;
grant usage on schema test to authenticated, anon;

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'sql-test-a@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'sql-test-b@example.com');

create function test.ok(p_pass boolean, p_name text) returns void language plpgsql as $$
begin
  if p_pass is not true then raise exception 'not ok - %', p_name; end if;
  raise notice 'ok - %', p_name;
end $$;

create function test.eq(p_got anyelement, p_want anyelement, p_name text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'not ok - %: got %, want %', p_name, p_got, p_want; end if;
  raise notice 'ok - %', p_name;
end $$;

-- The statement must fail, with this SQLSTATE and (when given) this hint.
create function test.fails(p_sql text, p_state text, p_name text, p_hint text default null) returns void
language plpgsql as $$
declare v_state text; v_hint text; v_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint, v_message = message_text;
  end;
  if v_state is null then raise exception 'not ok - %: succeeded', p_name; end if;
  if v_state <> p_state or (p_hint is not null and v_hint is distinct from p_hint) then
    raise exception 'not ok - %: got % % (%)', p_name, v_state, v_message, v_hint;
  end if;
  raise notice 'ok - %', p_name;
end $$;

-- Rows changed by the statement.
create function test.changed(p_sql text) returns bigint language plpgsql as $$
declare v_n bigint;
begin execute p_sql; get diagnostics v_n = row_count; return v_n; end $$;

-- Become a signed-in user ('a' or 'b'), or 'anon', the way PostgREST does.
create function test.login(p_who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who
    when 'a' then '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}'
    when 'b' then '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}'
    else '{"role":"anon"}' end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
end $$;
grant execute on all functions in schema test to authenticated, anon;

-- Minimal account for gate tests: settings, all six goals, race, trek, both savings goals.
create function test.seed() returns void language sql as $$
  insert into public.settings default values;
  insert into public.goals (key, title, gated_by_offer, status)
  select k, k, k <> 'career', case when k = 'career' then 'active' else 'sealed' end
  from unnest(array['career', 'bike', 'half_marathon', 'ebc', 'fitness_mind', 'life_admin']) k;
  insert into public.races (id) values ('10000000-0000-4000-8000-000000000001');
  insert into public.treks (id) values ('10000000-0000-4000-8000-000000000002');
  insert into public.savings_goals (id, key, title) values
    ('10000000-0000-4000-8000-000000000003', 'bike', 'Bike'),
    ('10000000-0000-4000-8000-000000000004', 'ebc', 'EBC'),
    ('10000000-0000-4000-8000-000000000005', 'laptop', 'Laptop');
$$;
grant execute on function test.seed() to authenticated;
