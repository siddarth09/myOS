-- gate_open() against the shared fixtures, the insert trigger, and the gate RPCs.
select set_config('test.fixtures', :'fixtures', true) \g /dev/null
select test.login('a');
do $$
declare f jsonb;
begin
  for f in select * from jsonb_array_elements(current_setting('test.fixtures')::jsonb) loop
    begin
      insert into public.offers (confirmed_at, revoked_at, deleted_at)
      select confirmed_at, revoked_at, deleted_at from jsonb_populate_recordset(null::public.offers, f -> 'offers');
      if jsonb_typeof(f -> 'settings') = 'object' then
        insert into public.settings (manual_unlock) values ((f #>> '{settings,manual_unlock}')::boolean);
      end if;
      perform test.eq(public.gate_open(), (f ->> 'expected')::boolean, 'fixture: ' || (f ->> 'name'));
      raise exception 'undo' using errcode = 'ZZ001';
    exception when sqlstate 'ZZ001' then null;
    end;
  end loop;
end $$;

select test.seed();
create temp table gated(name text, sql text);
insert into gated values
  ('runs', $$insert into public.runs (id, date) values ('20000000-0000-4000-8000-000000000001', '2027-02-01') on conflict (id) do update set notes = 'edited'$$),
  ('run_plan_sessions', $$insert into public.run_plan_sessions (id, race_id, date, week_no, kind) values ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '2027-02-01', 1, 'easy') on conflict (id) do update set description = 'edited'$$),
  ('trek_plan_sessions', $$insert into public.trek_plan_sessions (id, trek_id, date, week_no, kind) values ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', '2027-02-01', 1, 'stairs') on conflict (id) do update set description = 'edited'$$),
  ('bike_purchase', $$insert into public.bike_purchase (id) values ('20000000-0000-4000-8000-000000000004') on conflict (id) do update set notes = 'edited'$$),
  ('bike savings', $$insert into public.savings_contributions (id, savings_goal_id, date, amount) values ('20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000003', '2027-02-01', 50) on conflict (id) do update set note = 'edited'$$),
  ('ebc savings', $$insert into public.savings_contributions (id, savings_goal_id, date, amount) values ('20000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000004', '2027-02-01', 50) on conflict (id) do update set note = 'edited'$$);

select test.fails(sql, 'P0001', 'sealed: ' || name || ' refused', 'GATE_SEALED') from gated;
insert into public.savings_contributions (savings_goal_id, date, amount) values ('10000000-0000-4000-8000-000000000005', '2027-02-01', 50);
select test.ok(true, 'sealed: other savings goals accept contributions');
update public.goals set gated_by_offer = false where key = 'half_marathon';
savepoint ungated;
select test.eq(test.changed(sql), 1::bigint, 'a goal that is not gated accepts ' || name) from gated where name = 'runs';
rollback to ungated;
update public.goals set deleted_at = now() where key = 'half_marathon';
select test.fails(sql, 'P0001', 'a deleted goal row does not open its gate', 'GATE_SEALED') from gated where name = 'runs';
update public.goals set gated_by_offer = true, deleted_at = null where key = 'half_marathon';

-- Manual unlock.
savepoint manual;
select public.set_manual_unlock(true);
select public.set_manual_unlock(true);
select test.eq(test.changed(sql), 1::bigint, 'manual unlock: ' || name || ' accepted') from gated;
select test.eq(count(*)::int, 6, 'manual unlock activates every goal') from public.goals where status = 'active';
select test.ok(manual_unlock, 'manual unlock is stored') from public.settings;
select public.set_manual_unlock(false);
select public.set_manual_unlock(false);
select test.eq(count(*)::int, 5, 'turning it off seals the gated goals') from public.goals where status = 'sealed';
select test.eq(array_agg(event order by created_at), array['manual_unlock_on', 'manual_unlock_off'], 'each toggle is logged once') from public.gate_events;
rollback to manual;

-- Confirm.
insert into public.applications (id, role, status) values ('30000000-0000-4000-8000-000000000001', 'Robotics Engineer', 'interview');
update public.goals set status = 'done' where key = 'fitness_mind';
create temp table offer as select '{"id":"40000000-0000-4000-8000-000000000001","company":"Humanoid","role":"Robotics Engineer",
  "start_date":"2027-02-14","salary_amount":150000,"salary_period":"year","currency":"USD","letter_path":"p","extraction_method":"manual"}'::jsonb as j;
-- The row itself may reach the server, already confirmed, before the RPC does.
insert into public.offers (id, company, confirmed_at) values ('40000000-0000-4000-8000-000000000001', 'Humanoid', now());
select public.confirm_offer(j, '30000000-0000-4000-8000-000000000001') from offer;
select test.ok(confirmed_at is not null and revoked_at is null and salary_amount = 150000 and start_date = '2027-02-14', 'confirm stores the offer') from public.offers;
select test.eq(status, 'offer', 'confirm moves the application') from public.applications;
select test.eq(array_agg(status_from || '>' || status_to), array['interview>offer'], 'confirm logs the application event') from public.application_events;
select test.eq(count(*)::int, 5, 'confirm activates the gated goals') from public.goals where status = 'active';
select test.eq(count(*)::int, 4, 'confirm sets unlocked_at') from public.goals where unlocked_at is not null;
select test.eq(status, 'done', 'confirm leaves a done goal alone') from public.goals where key = 'fitness_mind';
select test.eq(array_agg(start_funding_on order by key), array['2027-02-15', '2027-02-15', null]::date[], 'confirm funds bike and ebc from the first payday') from public.savings_goals;
select test.eq(array_agg(event), array['offer_confirmed'], 'confirm logs one gate event') from public.gate_events;

update public.goals set status = 'paused' where key = 'bike';
select public.confirm_offer(j, '30000000-0000-4000-8000-000000000001') from offer;
select test.eq((select count(*)::int from public.gate_events) + (select count(*)::int from public.application_events) + (select count(*)::int from public.offers), 3, 'a repeated confirm adds nothing');
select test.eq(status, 'paused', 'a repeated confirm changes no goal') from public.goals where key = 'bike';
select test.eq(test.changed(sql), 1::bigint, 'offer: ' || name || ' accepted') from gated;

savepoint paused;
select public.set_manual_unlock(true);
select public.confirm_offer(j || '{"id":"40000000-0000-4000-8000-000000000009"}') from offer;
select test.eq(status, 'paused', 'manual unlock or a second offer does not wake a paused goal') from public.goals where key = 'bike';
rollback to paused;

-- Revoke.
select public.revoke_offer('40000000-0000-4000-8000-000000000001');
select public.revoke_offer('40000000-0000-4000-8000-000000000001');
select test.ok(revoked_at is not null and confirmed_at is not null, 'revoke marks the offer') from public.offers;
select test.eq(count(*)::int, 4, 'revoke seals gated goals that are not done') from public.goals where status = 'sealed';
select test.eq(count(*)::int, 1, 'revoke is logged once') from public.gate_events where event = 'offer_revoked';
select test.eq((select count(*)::int from public.runs), 1, 'revoke keeps logged data');
select test.eq(test.changed(sql), 1::bigint, 'after revoke: upsert of existing ' || name || ' accepted') from gated;
select test.eq(notes, 'edited', 'after revoke: the edit is stored') from public.runs;
select test.fails(replace(sql, '''20000000', '''21000000'), 'P0001', 'after revoke: new ' || name || ' refused', 'GATE_SEALED') from gated;

select public.confirm_offer(j) from offer;
select test.eq(public.gate_open(), true, 'a revoked offer can be confirmed again');
select public.confirm_offer(j || '{"id":"40000000-0000-4000-8000-000000000002"}') from offer;
select public.revoke_offer('40000000-0000-4000-8000-000000000001');
select test.eq(count(*)::int, 0, 'goals stay active while another offer stands') from public.goals where status = 'sealed';
select public.set_manual_unlock(true);
select public.revoke_offer('40000000-0000-4000-8000-000000000002');
select test.eq(count(*)::int, 0, 'goals stay active under manual unlock') from public.goals where status = 'sealed';
select public.set_manual_unlock(false);
select test.eq(count(*)::int, 4, 'manual unlock off seals again') from public.goals where status = 'sealed';

-- An offline tap at 09:00 and an edit at 09:05, both pushed later, in order.
update public.settings set edited_at = edited_at; -- no-op baseline
savepoint offline;
reset role;
alter table public.settings disable trigger t10_write;
update public.settings set edited_at = now() - interval '1 day';
alter table public.settings enable trigger t10_write;
select test.login('a');
select public.set_manual_unlock(true, now() - interval '10 minutes');
update public.settings set protein_target_g = 123, edited_at = now() - interval '5 minutes';
select test.eq(protein_target_g, 123, 'an edit made after an offline gate change survives it') from public.settings;
rollback to offline;

select test.fails('select public.confirm_offer(''{"company":"X"}'')', '22023', 'confirm needs an id');

-- Paydays.
reset role;
select test.eq(private.next_payday(d), want, 'payday after ' || d) from (values
  ('2027-03-01'::date, '2027-03-15'::date), ('2027-03-14', '2027-03-15'), ('2027-03-15', '2027-03-31'),
  ('2027-03-30', '2027-03-31'), ('2027-03-31', '2027-04-15'), ('2027-04-30', '2027-05-15'),
  ('2027-02-14', '2027-02-15'), ('2027-02-15', '2027-02-28'), ('2027-02-27', '2027-02-28'), ('2027-02-28', '2027-03-15'),
  ('2028-02-15', '2028-02-29'), ('2028-02-28', '2028-02-29'), ('2028-02-29', '2028-03-15'), ('2027-12-31', '2028-01-15')
) t(d, want);
select test.login('a');
select public.confirm_offer('{"id":"40000000-0000-4000-8000-000000000003","start_date":"2027-02-15"}', null, '2027-03-05');
select test.eq(start_funding_on, '2027-03-05'::date, 'a given first payday is used') from public.savings_goals where key = 'bike';
