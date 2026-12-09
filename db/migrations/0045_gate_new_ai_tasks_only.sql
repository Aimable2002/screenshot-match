-- Restore the new-task gate without interrupting tasks that already hold a reservation.
-- Settlement remains unrestricted and may record debt for an in-flight task.
alter table public.ai_credit_reservations
  drop constraint if exists ai_credit_reservations_reserved_credits_check;
alter table public.ai_credit_reservations
  add constraint ai_credit_reservations_reserved_credits_check
  check (reserved_credits >= 0);

drop trigger if exists ai_credit_reservations_debt_guard on public.ai_credit_reservations;
drop function if exists public.kaliza_block_new_ai_tasks_with_debt();

create or replace function public.kaliza_reserve_ai_credits(
  p_user_id uuid,
  p_business_id uuid,
  p_task_id text,
  p_amount integer
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.platform_config%rowtype;
  acct public.ai_credit_accounts%rowtype;
  daily_take integer;
  sub_take integer;
  purchased_take integer;
  reserve_amount integer;
  available integer;
  reservation_id uuid;
  reset_day date;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid reservation amount';
  end if;

  if not exists (
    select 1 from public.businesses
    where id = p_business_id and owner_id = p_user_id
  ) then
    raise exception 'business access denied';
  end if;

  select * into cfg from public.platform_config where id = true;
  if not found then
    raise exception 'platform configuration unavailable';
  end if;

  reset_day := (now() at time zone cfg.server_timezone)::date;

  insert into public.ai_credit_accounts(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select * into acct
  from public.ai_credit_accounts
  where user_id = p_user_id
  for update;

  if acct.daily_reset_on is distinct from reset_day then
    update public.ai_credit_accounts
    set daily_credits_remaining = cfg.daily_free_ai_credits,
        daily_reset_on = reset_day
    where user_id = p_user_id
    returning * into acct;

    insert into public.ai_credit_ledger(
      user_id, bucket, entry_type, amount, idempotency_key, note
    )
    values (
      p_user_id, 'daily', 'daily_grant', cfg.daily_free_ai_credits,
      'daily:' || p_user_id::text || ':' || reset_day::text,
      'Daily free AI allowance'
    )
    on conflict (idempotency_key) do nothing;
  end if;

  available := acct.daily_credits_remaining
    + acct.subscription_credits
    + acct.purchased_credits;
  -- A new task requires a strictly positive spendable balance and no carried debt.
  -- Existing in-flight tasks do not call this reservation RPC again; their settlement can still create debt.
  if coalesce(acct.debt_credits, 0) > 0 or available <= 0 then
    raise exception 'insufficient AI credits: new tasks require a positive balance and no outstanding debt';
  end if;

  reserve_amount := least(p_amount, available);

  daily_take := least(acct.daily_credits_remaining, reserve_amount);
  sub_take := least(acct.subscription_credits, reserve_amount - daily_take);
  purchased_take := reserve_amount - daily_take - sub_take;

  update public.ai_credit_accounts
  set daily_credits_remaining = daily_credits_remaining - daily_take,
      subscription_credits = subscription_credits - sub_take,
      purchased_credits = purchased_credits - purchased_take,
      reserved_credits = reserved_credits + reserve_amount,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.ai_credit_reservations(
    user_id, business_id, task_id, reserved_credits,
    daily_bucket, subscription_bucket, purchased_bucket
  )
  values (
    p_user_id, p_business_id, p_task_id, reserve_amount,
    daily_take, sub_take, purchased_take
  )
  returning id into reservation_id;

  insert into public.ai_credit_ledger(
    user_id, business_id, reservation_id, bucket, entry_type, amount, idempotency_key, note
  )
  values (
    p_user_id, p_business_id, reservation_id, 'adjustment', 'reserve',
    -reserve_amount, 'reserve:' || reservation_id::text,
    'AI task credit reservation; any unpaid usage is settled as account debt'
  )
  on conflict (idempotency_key) do nothing;

  return reservation_id;
end;
$$;

revoke all on function public.kaliza_reserve_ai_credits(uuid, uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.kaliza_reserve_ai_credits(uuid, uuid, text, integer)
  to service_role;
