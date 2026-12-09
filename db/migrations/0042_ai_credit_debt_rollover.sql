-- Successful agent tasks may consume beyond the user's reserved balance.
-- The unfunded portion becomes an explicit AI credit debt, recovered from the next
-- AI top-up or subscription credit grant. Advertising deposits remain segregated.

alter table public.ai_credit_accounts
  add column if not exists debt_credits bigint not null default 0
  check (debt_credits >= 0);

create or replace function public.kaliza_recover_ai_credit_debt(
  p_user_id uuid,
  p_payment_intent_id uuid
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  acct public.ai_credit_accounts%rowtype;
  purchased_take bigint;
  subscription_take bigint;
  recovered bigint;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  if p_user_id is null or p_payment_intent_id is null then
    raise exception 'user and payment intent are required';
  end if;

  select * into acct
  from public.ai_credit_accounts
  where user_id = p_user_id
  for update;

  if not found or acct.debt_credits <= 0 then
    return 0;
  end if;

  purchased_take := least(acct.purchased_credits, acct.debt_credits);
  subscription_take := least(
    acct.subscription_credits,
    acct.debt_credits - purchased_take
  );
  recovered := purchased_take + subscription_take;

  if recovered <= 0 then
    return 0;
  end if;

  update public.ai_credit_accounts
  set purchased_credits = purchased_credits - purchased_take,
      subscription_credits = subscription_credits - subscription_take,
      debt_credits = debt_credits - recovered,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.ai_credit_ledger(
    user_id, bucket, entry_type, amount, idempotency_key, note
  )
  values (
    p_user_id,
    'adjustment',
    'adjustment',
    -recovered::integer,
    'ai-debt-recovery:' || p_payment_intent_id::text,
    'AI credit debt recovered from a verified customer credit deposit'
  )
  on conflict (idempotency_key) do nothing;

  return recovered;
end;
$$;

revoke all on function public.kaliza_recover_ai_credit_debt(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.kaliza_recover_ai_credit_debt(uuid, uuid)
  to service_role;

-- A task that is already running may create debt at settlement. New tasks wait until
-- a later AI credit top-up or subscription grant clears that debt.
create or replace function public.kaliza_block_new_ai_tasks_with_debt()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare outstanding bigint;
begin
  select debt_credits into outstanding
  from public.ai_credit_accounts
  where user_id = new.user_id
  for update;

  if coalesce(outstanding, 0) > 0 then
    raise exception 'outstanding AI credit debt';
  end if;

  return new;
end;
$$;

drop trigger if exists ai_credit_reservations_debt_guard on public.ai_credit_reservations;
create trigger ai_credit_reservations_debt_guard
before insert on public.ai_credit_reservations
for each row execute function public.kaliza_block_new_ai_tasks_with_debt();

-- Replace the original settlement routine so actual usage can exceed the reservation.
-- Reserved buckets are consumed first; any remainder is recorded as account debt.
create or replace function public.kaliza_settle_ai_credits(
  p_reservation_id uuid,
  p_actual_credits integer,
  p_provider_model text,
  p_provider_request_id text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_provider_cost_usd numeric,
  p_retail_value_usd numeric,
  p_task_type text default 'agent'
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.ai_credit_reservations%rowtype;
  a public.ai_credit_accounts%rowtype;
  cfg public.platform_config%rowtype;
  daily_release integer;
  sub_release integer;
  purchased_release integer;
  daily_used integer;
  sub_used integer;
  purchased_used integer;
  unspent integer;
  extra_needed integer;
  extra_daily_used integer;
  extra_sub_used integer;
  extra_purchased_used integer;
  debt_increment integer;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  if p_actual_credits is null or p_actual_credits < 0 then
    raise exception 'invalid actual usage';
  end if;

  select * into r
  from public.ai_credit_reservations
  where id = p_reservation_id
  for update;

  if not found or r.status <> 'reserved' then
    return false;
  end if;

  select * into a
  from public.ai_credit_accounts
  where user_id = r.user_id
  for update;

  select * into cfg
  from public.platform_config
  where id = true;

  daily_used := least(r.daily_bucket, p_actual_credits);
  sub_used := least(
    r.subscription_bucket,
    greatest(0, p_actual_credits - daily_used)
  );
  purchased_used := least(
    r.purchased_bucket,
    greatest(0, p_actual_credits - daily_used - sub_used)
  );

  unspent := greatest(0, r.reserved_credits - p_actual_credits);
  extra_needed := greatest(0, p_actual_credits - r.reserved_credits);
  extra_daily_used := least(a.daily_credits_remaining, extra_needed);
  extra_sub_used := least(
    a.subscription_credits,
    greatest(0, extra_needed - extra_daily_used)
  );
  extra_purchased_used := least(
    a.purchased_credits,
    greatest(0, extra_needed - extra_daily_used - extra_sub_used)
  );
  debt_increment := greatest(
    0,
    extra_needed - extra_daily_used - extra_sub_used - extra_purchased_used
  );

  daily_release := case
    when (now() at time zone cfg.server_timezone)::date =
      (r.created_at at time zone cfg.server_timezone)::date
    then r.daily_bucket - daily_used
    else 0
  end;
  sub_release := r.subscription_bucket - sub_used;
  purchased_release := r.purchased_bucket - purchased_used;

  update public.ai_credit_accounts
  set daily_credits_remaining = daily_credits_remaining + daily_release - extra_daily_used,
      subscription_credits = subscription_credits + sub_release - extra_sub_used,
      purchased_credits = purchased_credits + purchased_release - extra_purchased_used,
      reserved_credits = greatest(0, reserved_credits - r.reserved_credits),
      debt_credits = debt_credits + debt_increment,
      updated_at = now()
  where user_id = r.user_id;

  update public.ai_credit_reservations
  set status = 'settled',
      settled_at = now()
  where id = r.id;

  insert into public.ai_credit_ledger(
    user_id, business_id, reservation_id, bucket, entry_type, amount, idempotency_key, note
  )
  values
    (
      r.user_id, r.business_id, r.id, 'adjustment', 'consume',
      -p_actual_credits, 'consume:' || r.id::text, 'Settled AI usage including any credit debt'
    ),
    (
      r.user_id, r.business_id, r.id, 'adjustment', 'release',
      unspent, 'settlement-release:' || r.id::text, 'Unused reserved credits released'
    )
  on conflict (idempotency_key) do nothing;

  insert into public.ai_usage_events(
    user_id, business_id, reservation_id, task_id, task_type, provider_model,
    provider_request_id, input_tokens, output_tokens, provider_cost_usd,
    retail_value_usd, credits_charged, status
  )
  values (
    r.user_id, r.business_id, r.id, r.task_id, p_task_type, p_provider_model,
    p_provider_request_id, greatest(0, p_input_tokens), greatest(0, p_output_tokens),
    greatest(0, p_provider_cost_usd), greatest(0, p_retail_value_usd),
    p_actual_credits, 'succeeded'
  )
  on conflict (provider_request_id) do nothing;

  return true;
end;
$$;

revoke all on function public.kaliza_settle_ai_credits(
  uuid, integer, text, text, integer, integer, numeric, numeric, text
) from public, anon, authenticated;
grant execute on function public.kaliza_settle_ai_credits(
  uuid, integer, text, text, integer, integer, numeric, numeric, text
) to service_role;

-- Replace payment completion so debt recovery is atomic with the verified credit grant.
-- Ad deposits intentionally do not repay AI debt; advertising funds remain segregated.
create or replace function public.kaliza_complete_payment(
  p_payment_intent_id uuid,
  p_provider_reference text,
  p_provider_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.payment_intents%rowtype;
  cfg public.platform_config%rowtype;
  fee bigint;
  net bigint;
  deposit_id uuid;
  credits integer;
  old_subscription_credits integer;
  included_credits integer;
  recovered_debt bigint := 0;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  select * into p
  from public.payment_intents
  where id = p_payment_intent_id
  for update;

  if not found then
    raise exception 'payment intent not found';
  end if;

  if p.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'already_processed', true);
  end if;

  if p.status not in ('pending', 'processing') then
    raise exception 'payment intent is not payable';
  end if;

  select * into cfg from public.platform_config where id = true;

  if p.purpose = 'ad_deposit' then
    fee := round(p.amount_minor * cfg.marketing_fee_rate);
    net := p.amount_minor - fee;

    insert into public.deposits(
      business_id, user_id, tx_ref, provider_ref, currency, gross_minor,
      fee_rate, fee_minor, net_minor, status, verified_at
    )
    values (
      p.business_id, p.user_id, p.reference, p_provider_reference, p.currency,
      p.amount_minor, cfg.marketing_fee_rate, fee, net, 'succeeded', now()
    )
    on conflict (tx_ref) do nothing
    returning id into deposit_id;

    if deposit_id is not null then
      insert into public.ledger_entries(
        business_id, entry_type, amount_minor, currency, fee_rate, deposit_id, idempotency_key, note
      )
      values
        (p.business_id, 'deposit_gross', p.amount_minor, p.currency, cfg.marketing_fee_rate, deposit_id, 'deposit:' || p.id::text, 'Verified gross advertising deposit'),
        (p.business_id, 'marketing_fee', fee, p.currency, cfg.marketing_fee_rate, deposit_id, 'fee:' || p.id::text, 'Marketing fee deducted from gross deposit'),
        (p.business_id, 'net_allocation', net, p.currency, cfg.marketing_fee_rate, deposit_id, 'allocation:' || p.id::text, 'Net advertising allocation');
    end if;

  elsif p.purpose = 'ai_topup' then
    credits := coalesce(p.credit_amount, 0);
    if credits <= 0 then
      raise exception 'top-up credit amount missing';
    end if;

    insert into public.ai_credit_accounts(user_id, purchased_credits)
    values (p.user_id, credits)
    on conflict (user_id) do update
      set purchased_credits = public.ai_credit_accounts.purchased_credits + excluded.purchased_credits,
          updated_at = now();

    insert into public.ai_credit_ledger(
      user_id, bucket, entry_type, amount, idempotency_key, note
    )
    values (
      p.user_id, 'purchased', 'topup', credits, 'topup:' || p.id::text,
      'Verified AI credit top-up'
    )
    on conflict (idempotency_key) do nothing;

    recovered_debt := public.kaliza_recover_ai_credit_debt(p.user_id, p.id);

  elsif p.purpose = 'subscription' then
    if p.subscription_plan_id is null then
      raise exception 'subscription plan missing';
    end if;

    update public.subscriptions
    set plan_id = p.subscription_plan_id,
        status = 'active',
        current_period_start = now(),
        current_period_end = now() + (
          select case when billing_period = 'yearly'
            then interval '1 year' else interval '1 month' end
          from public.subscription_plans
          where id = p.subscription_plan_id
        ),
        updated_at = now()
    where user_id = p.user_id and status = 'active';

    if not found then
      insert into public.subscriptions(
        user_id, plan_id, status, current_period_start, current_period_end
      )
      select p.user_id, sp.id, 'active', now(),
        now() + case when sp.billing_period = 'yearly'
          then interval '1 year' else interval '1 month' end
      from public.subscription_plans sp
      where sp.id = p.subscription_plan_id;
    end if;

    select sp.included_credits into included_credits
    from public.subscription_plans sp
    where sp.id = p.subscription_plan_id;

    select subscription_credits into old_subscription_credits
    from public.ai_credit_accounts
    where user_id = p.user_id;

    insert into public.ai_credit_ledger(
      user_id, bucket, entry_type, amount, idempotency_key, note
    )
    values (
      p.user_id, 'subscription', 'subscription_grant', included_credits,
      'subscription-start:' || p.id::text, 'Verified initial subscription payment'
    )
    on conflict (idempotency_key) do nothing;

    if not cfg.subscription_credit_rollover_enabled
      and coalesce(old_subscription_credits, 0) > 0 then
      insert into public.ai_credit_ledger(
        user_id, bucket, entry_type, amount, idempotency_key, note
      )
      values (
        p.user_id, 'subscription', 'expiry', -old_subscription_credits,
        'subscription-start-expiry:' || p.id::text,
        'Unused included subscription credits expired at the start of a new billing period'
      )
      on conflict (idempotency_key) do nothing;
    end if;

    insert into public.ai_credit_accounts(user_id, subscription_credits)
    values (p.user_id, included_credits)
    on conflict (user_id) do update
      set subscription_credits = case
        when cfg.subscription_credit_rollover_enabled
          then public.ai_credit_accounts.subscription_credits + excluded.subscription_credits
        else excluded.subscription_credits
      end,
      updated_at = now();

    recovered_debt := public.kaliza_recover_ai_credit_debt(p.user_id, p.id);
  end if;

  update public.payment_intents
  set status = 'succeeded',
      provider_status = 'succeeded',
      provider_charge_id = p_provider_reference,
      fee_rate = case when p.purpose = 'ad_deposit' then cfg.marketing_fee_rate else null end,
      fee_minor = case when p.purpose = 'ad_deposit' then fee else null end,
      net_minor = case when p.purpose = 'ad_deposit' then net else null end,
      provider_payload = p_provider_payload,
      verified_at = now(),
      updated_at = now()
  where id = p.id;

  return jsonb_build_object(
    'ok', true,
    'already_processed', false,
    'fee_minor', fee,
    'net_minor', net,
    'deposit_id', deposit_id,
    'ai_debt_recovered', recovered_debt
  );
end;
$$;

revoke all on function public.kaliza_complete_payment(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.kaliza_complete_payment(uuid, text, jsonb)
  to service_role;
