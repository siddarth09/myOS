-- The Offer Gate (CLAUDE.md 5). gate_open() must agree with js/core/gate.js; both are tested against
-- tests/sql/gate-fixtures.json.

create function public.gate_open() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.offers
    where user_id = auth.uid() and confirmed_at is not null and revoked_at is null and deleted_at is null
  ) or exists (
    select 1 from public.settings
    where user_id = auth.uid() and manual_unlock and deleted_at is null
  );
$$;

-- Refuses inserts into gated tables while sealed. The argument is the goal the table feeds; without
-- one the goal is the savings goal's key.
create function private.require_gate() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_goal text := tg_argv[0];
  v_exists boolean;
begin
  if public.gate_open() then
    return new;
  end if;

  if v_goal is null then
    select key into v_goal from public.savings_goals where id = new.savings_goal_id;
    if v_goal is null or v_goal not in ('bike', 'ebc') then
      return new;
    end if;
  end if;

  -- Which goals are gated is data (CLAUDE.md 1).
  if exists (select 1 from public.goals where user_id = new.user_id and key = v_goal and not gated_by_offer and deleted_at is null) then
    return new;
  end if;

  -- Insert triggers also fire for "insert ... on conflict do update". Edits to rows logged while the
  -- gate was open must keep syncing after a revoke.
  execute format('select exists (select 1 from %I.%I where id = $1)', tg_table_schema, tg_table_name)
    into v_exists using new.id;
  if v_exists then
    return new;
  end if;

  raise exception 'This goal is sealed. It unlocks with your offer.'
    using errcode = 'P0001', hint = 'GATE_SEALED';
end $$;

create trigger t20_gate before insert on public.runs
  for each row execute function private.require_gate('half_marathon');
create trigger t20_gate before insert on public.run_plan_sessions
  for each row execute function private.require_gate('half_marathon');
create trigger t20_gate before insert on public.trek_plan_sessions
  for each row execute function private.require_gate('ebc');
create trigger t20_gate before insert on public.bike_purchase
  for each row execute function private.require_gate('bike');
create trigger t20_gate before insert on public.savings_contributions
  for each row execute function private.require_gate();

-- Semi-monthly pay: the 15th and the last day of the month, strictly after the start date.
create function private.next_payday(p_start date) returns date
language sql immutable set search_path = '' as $$
  select case
    when extract(day from p_start) < 15 then date_trunc('month', p_start)::date + 14
    when p_start < (date_trunc('month', p_start) + interval '1 month - 1 day')::date
      then (date_trunc('month', p_start) + interval '1 month - 1 day')::date
    else (date_trunc('month', p_start) + interval '1 month')::date + 14
  end;
$$;

-- Makes the status of every gated goal follow the gate. Opening wakes sealed goals only, so a goal paused
-- while the gate was already open stays paused. Sealing covers paused ones too. Done goals never change.
create function private.sync_goals_to_gate(p_at timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  v_status text := case when public.gate_open() then 'active' else 'sealed' end;
begin
  update public.goals
  set status = v_status,
      unlocked_at = case when v_status = 'active' then p_at else unlocked_at end,
      edited_at = greatest(edited_at, p_at)
  where user_id = auth.uid() and gated_by_offer and deleted_at is null
    and status = any (case when v_status = 'active' then array['sealed'] else array['active', 'paused'] end);
end $$;

-- Common start of the gate RPCs: who is calling, one gate change at a time, and when the user made
-- it. The RPC may run long after an offline tap; using the tap time keeps edits made after the tap
-- from looking older than the RPC and being dropped.
create function private.begin_gate_change(p_edited_at timestamptz) returns timestamptz
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gate:' || auth.uid()::text, 0));
  return least(coalesce(p_edited_at, clock_timestamp()), clock_timestamp());
end $$;

create function public.confirm_offer(
  p_offer jsonb, p_application_id uuid default null, p_first_payday date default null
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_offer public.offers := jsonb_populate_record(null::public.offers, p_offer);
  v_at timestamptz := private.begin_gate_change(v_offer.edited_at);
  v_payday date := coalesce(p_first_payday, private.next_payday(v_offer.start_date));
  v_from text;
begin
  if v_offer.id is null then
    raise exception 'confirm_offer needs an offer id.' using errcode = '22023';
  end if;

  -- A retry after a lost response. The audit log decides, not offers.confirmed_at, because the offer
  -- row itself may have been pushed before this call.
  if exists (
    select 1 from public.offers
    where id = v_offer.id and confirmed_at is not null and revoked_at is null and deleted_at is null
  ) and 'offer_confirmed' = (
    select event from public.gate_events where offer_id = v_offer.id order by created_at desc limit 1
  ) then
    return;
  end if;

  insert into public.offers as o (
    id, user_id, company, role, start_date, salary_amount, salary_period, currency, letter_path,
    extracted, extraction_method, confirmed_at, revoked_at, notes, created_at, edited_at
  ) values (
    v_offer.id, auth.uid(), v_offer.company, v_offer.role, v_offer.start_date, v_offer.salary_amount,
    v_offer.salary_period, coalesce(v_offer.currency, 'USD'), v_offer.letter_path, v_offer.extracted,
    v_offer.extraction_method, least(coalesce(v_offer.confirmed_at, v_at), v_at), null, v_offer.notes,
    v_offer.created_at, v_at
  )
  on conflict (id) do update set
    company = excluded.company, role = excluded.role, start_date = excluded.start_date,
    salary_amount = excluded.salary_amount, salary_period = excluded.salary_period,
    currency = excluded.currency, letter_path = coalesce(excluded.letter_path, o.letter_path),
    extracted = coalesce(excluded.extracted, o.extracted),
    extraction_method = coalesce(excluded.extraction_method, o.extraction_method),
    confirmed_at = excluded.confirmed_at, revoked_at = null, deleted_at = null, notes = excluded.notes,
    edited_at = greatest(o.edited_at, excluded.edited_at);

  if p_application_id is not null then
    select status into v_from from public.applications where id = p_application_id and deleted_at is null for update;
    if found and v_from <> 'offer' then
      update public.applications
      set status = 'offer', edited_at = greatest(edited_at, v_at)
      where id = p_application_id;
      insert into public.application_events (application_id, status_from, status_to, happened_on, note, edited_at)
      values (
        p_application_id, v_from, 'offer',
        (v_at at time zone coalesce((select timezone from public.settings where user_id = auth.uid()), 'America/New_York'))::date,
        'Offer confirmed', v_at
      );
    end if;
  end if;

  perform private.sync_goals_to_gate(v_at);

  if v_payday is not null then
    update public.savings_goals
    set start_funding_on = v_payday, edited_at = greatest(edited_at, v_at)
    where user_id = auth.uid() and key in ('bike', 'ebc') and deleted_at is null;
  end if;

  insert into public.gate_events (event, offer_id, payload, created_at, edited_at)
  values (
    'offer_confirmed', v_offer.id,
    jsonb_build_object('company', v_offer.company, 'role', v_offer.role, 'start_date', v_offer.start_date,
      'application_id', p_application_id, 'first_payday', v_payday),
    clock_timestamp(), v_at
  );
end $$;

create function public.revoke_offer(p_offer_id uuid, p_edited_at timestamptz default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_at timestamptz := private.begin_gate_change(p_edited_at);
  v_offer public.offers;
begin
  select * into v_offer from public.offers where id = p_offer_id for update;
  if not found or v_offer.confirmed_at is null then
    return;
  end if;
  if v_offer.revoked_at is not null and 'offer_revoked' = (
    select event from public.gate_events where offer_id = p_offer_id order by created_at desc limit 1
  ) then
    return;
  end if;

  update public.offers
  set revoked_at = coalesce(revoked_at, v_at), edited_at = greatest(edited_at, v_at)
  where id = p_offer_id;

  -- Goals stay active while manual unlock or another confirmed offer holds the gate open.
  perform private.sync_goals_to_gate(v_at);

  insert into public.gate_events (event, offer_id, payload, created_at, edited_at)
  values ('offer_revoked', p_offer_id, jsonb_build_object('company', v_offer.company), clock_timestamp(), v_at);
end $$;

create function public.set_manual_unlock(p_on boolean, p_edited_at timestamptz default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_at timestamptz := private.begin_gate_change(p_edited_at);
  v_current boolean;
  v_logged boolean;
begin
  if p_on is null then
    raise exception 'set_manual_unlock needs true or false.' using errcode = '22023';
  end if;
  select manual_unlock into v_current from public.settings where user_id = auth.uid() for update;
  if not found then
    raise exception 'Settings have not been created yet.' using errcode = 'P0002';
  end if;
  v_logged := coalesce((
    select event = 'manual_unlock_on' from public.gate_events
    where user_id = auth.uid() and event in ('manual_unlock_on', 'manual_unlock_off')
    order by created_at desc limit 1
  ), false);
  if v_current = p_on and v_logged = p_on then
    return;
  end if;

  update public.settings
  set manual_unlock = p_on, edited_at = greatest(edited_at, v_at)
  where user_id = auth.uid();

  perform private.sync_goals_to_gate(v_at);

  if v_logged <> p_on then
    insert into public.gate_events (event, created_at, edited_at)
    values (case when p_on then 'manual_unlock_on' else 'manual_unlock_off' end, clock_timestamp(), v_at);
  end if;
end $$;
