-- Extend a running AI task's reservation from the user's remaining credit buckets.
-- This lets the agent finish its work without exceeding the customer's available credits.
create or replace function public.kaliza_extend_ai_reservation(
  p_reservation_id uuid,
  p_requested_credits integer
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.ai_credit_reservations%rowtype;
  acct public.ai_credit_accounts%rowtype;
  cfg public.platform_config%rowtype;
  reset_day date;
  available integer;
  extension_amount integer;
  daily_take integer;
  sub_take integer;
  purchased_take integer;
  new_reserved integer;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  if p_requested_credits is null or p_requested_credits <= 0 then
    return 0;
  end if;

  select * into r
  from public.ai_credit_reservations
  where id = p_reservation_id
  for update;

  if not found or r.status <> 'reserved' then
    return 0;
  end if;

  select * into cfg from public.platform_config where id = true;
  if not found then
    raise exception 'platform configuration unavailable';
  end if;

  reset_day := (now() at time zone cfg.server_timezone)::date;

  insert into public.ai_credit_accounts(user_id)
  values (r.user_id)
  on conflict (user_id) do nothing;

  select * into acct
  from public.ai_credit_accounts
  where user_id = r.user_id
  for update;

  if acct.daily_reset_on is distinct from reset_day then
    update public.ai_credit_accounts
    set daily_credits_remaining = cfg.daily_free_ai_credits,
        daily_reset_on = reset_day
    where user_id = r.user_id
    returning * into acct;

    insert into public.ai_credit_ledger(
      user_id, bucket, entry_type, amount, idempotency_key, note
    )
    values (
      r.user_id, 'daily', 'daily_grant', cfg.daily_free_ai_credits,
      'daily:' || r.user_id::text || ':' || reset_day::text,
      'Daily free AI allowance'
    )
    on conflict (idempotency_key) do nothing;
  end if;

  available := acct.daily_credits_remaining + acct.subscription_credits + acct.purchased_credits;
  extension_amount := least(p_requested_credits, available);

  if extension_amount <= 0 then
    return 0;
  end if;

  -- Daily credits are only attached to reservations created in the current reset day.
  -- This keeps an overnight task from refunding today's unused allowance into yesterday's bucket.
  daily_take := case
    when (r.created_at at time zone cfg.server_timezone)::date = reset_day
      then least(acct.daily_credits_remaining, extension_amount)
    else 0
  end;
  sub_take := least(acct.subscription_credits, extension_amount - daily_take);
  purchased_take := extension_amount - daily_take - sub_take;
  new_reserved := r.reserved_credits + extension_amount;

  update public.ai_credit_accounts
  set daily_credits_remaining = daily_credits_remaining - daily_take,
      subscription_credits = subscription_credits - sub_take,
      purchased_credits = purchased_credits - purchased_take,
      reserved_credits = reserved_credits + extension_amount,
      updated_at = now()
  where user_id = r.user_id;

  update public.ai_credit_reservations
  set reserved_credits = new_reserved,
      daily_bucket = daily_bucket + daily_take,
      subscription_bucket = subscription_bucket + sub_take,
      purchased_bucket = purchased_bucket + purchased_take
  where id = r.id;

  insert into public.ai_credit_ledger(
    user_id, business_id, reservation_id, bucket, entry_type, amount, idempotency_key, note
  )
  values (
    r.user_id, r.business_id, r.id, 'adjustment', 'reserve', -extension_amount,
    'reserve-extension:' || r.id::text || ':' || new_reserved::text,
    'Additional AI task credits reserved at settlement'
  )
  on conflict (idempotency_key) do nothing;

  return extension_amount;
end;
$$;

revoke all on function public.kaliza_extend_ai_reservation(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.kaliza_extend_ai_reservation(uuid, integer)
  to service_role;
