-- Functions are executable by everyone when created. Only signed-in users may call these.
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

grant execute on function
  public.gate_open(),
  public.seed_user(jsonb),
  public.confirm_offer(jsonb, uuid, date),
  public.revoke_offer(uuid, timestamptz),
  public.set_manual_unlock(boolean, timestamptz)
to authenticated;

-- The RPCs and triggers above run as the caller, so the caller needs their helpers too.
grant execute on function
  private.next_payday(date),
  private.sync_goals_to_gate(timestamptz),
  private.begin_gate_change(timestamptz),
  private.has_forbidden_food(text)
to authenticated, service_role;
grant execute on function public.gate_open() to service_role;
