-- Keep the complete service-package terms attached to a paid subscription.
alter table public.payment_intents add column if not exists plan_snapshot jsonb;
alter table public.subscriptions add column if not exists plan_snapshot jsonb;

update public.subscriptions s
set plan_snapshot = jsonb_build_object(
  'id', sp.id,
  'code', sp.code,
  'name', sp.name,
  'description', sp.description,
  'price_minor', coalesce(s.amount_minor, sp.price_minor),
  'currency', coalesce(s.currency, sp.currency),
  'currency_precision', coalesce(s.currency_precision, sp.currency_precision),
  'billing_period', sp.billing_period,
  'included_credits', sp.included_credits,
  'entitlements', sp.entitlements,
  'image_commitment_min', sp.image_commitment_min,
  'image_commitment_max', sp.image_commitment_max,
  'video_commitment_min', sp.video_commitment_min,
  'video_commitment_max', sp.video_commitment_max
)
from public.subscription_plans sp
where s.plan_id = sp.id and s.plan_snapshot is null;

create or replace function public.kaliza_complete_payment(
  p_payment_intent_id uuid,
  p_provider_reference text,
  p_provider_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  p public.payment_intents%rowtype;
  cfg public.platform_config%rowtype;
  fee bigint;
  net bigint;
  deposit_id uuid;
  credits integer;
  old_subscription_credits integer;
  included_credits integer;
  billing_period text;
  purchase_plan_snapshot jsonb;
  recovered_debt bigint := 0;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  select * into p from public.payment_intents where id = p_payment_intent_id for update;
  if not found then raise exception 'payment intent not found'; end if;
  if p.status = 'succeeded' then return jsonb_build_object('ok', true, 'already_processed', true); end if;
  if p.status not in ('pending', 'processing') then raise exception 'payment intent is not payable'; end if;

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
    on conflict (tx_ref) do nothing returning id into deposit_id;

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
    if credits <= 0 then raise exception 'top-up credit amount missing'; end if;
    insert into public.ai_credit_accounts(user_id, purchased_credits)
    values (p.user_id, credits)
    on conflict (user_id) do update
      set purchased_credits = public.ai_credit_accounts.purchased_credits + excluded.purchased_credits,
          updated_at = now();
    insert into public.ai_credit_ledger(user_id, bucket, entry_type, amount, idempotency_key, note)
    values (p.user_id, 'purchased', 'topup', credits, 'topup:' || p.id::text, 'Verified AI credit top-up')
    on conflict (idempotency_key) do nothing;
    recovered_debt := public.kaliza_recover_ai_credit_debt(p.user_id, p.id);

  elsif p.purpose = 'subscription' then
    if p.subscription_plan_id is null then raise exception 'subscription plan missing'; end if;
    select
      coalesce(p.credit_amount, sp.included_credits),
      coalesce(p.billing_period_snapshot, sp.billing_period),
      coalesce(p.plan_snapshot, jsonb_build_object(
        'id', sp.id,
        'code', sp.code,
        'name', sp.name,
        'description', sp.description,
        'price_minor', p.amount_minor,
        'currency', p.currency,
        'currency_precision', p.currency_precision,
        'billing_period', sp.billing_period,
        'included_credits', sp.included_credits,
        'entitlements', sp.entitlements,
        'image_commitment_min', sp.image_commitment_min,
        'image_commitment_max', sp.image_commitment_max,
        'video_commitment_min', sp.video_commitment_min,
        'video_commitment_max', sp.video_commitment_max
      ))
    into included_credits, billing_period, purchase_plan_snapshot
    from public.subscription_plans sp
    where sp.id = p.subscription_plan_id;
    if included_credits is null or included_credits < 0 then raise exception 'subscription credit snapshot missing'; end if;
    if billing_period not in ('monthly','yearly') then raise exception 'subscription billing period snapshot missing'; end if;

    update public.subscriptions
    set plan_id = p.subscription_plan_id,
        status = 'active',
        current_period_start = now(),
        current_period_end = now() + case when billing_period = 'yearly' then interval '1 year' else interval '1 month' end,
        plan_snapshot = purchase_plan_snapshot,
        updated_at = now()
    where user_id = p.user_id and status = 'active';
    if not found then
      insert into public.subscriptions(user_id, plan_id, status, current_period_start, current_period_end, plan_snapshot)
      values (
        p.user_id, p.subscription_plan_id, 'active', now(),
        now() + case when billing_period = 'yearly' then interval '1 year' else interval '1 month' end,
        purchase_plan_snapshot
      );
    end if;

    select subscription_credits into old_subscription_credits
    from public.ai_credit_accounts where user_id = p.user_id;
    insert into public.ai_credit_ledger(user_id, bucket, entry_type, amount, idempotency_key, note)
    values (
      p.user_id, 'subscription', 'subscription_grant', included_credits,
      'subscription-start:' || p.id::text, 'Verified initial subscription payment'
    )
    on conflict (idempotency_key) do nothing;

    if not cfg.subscription_credit_rollover_enabled and coalesce(old_subscription_credits, 0) > 0 then
      insert into public.ai_credit_ledger(user_id, bucket, entry_type, amount, idempotency_key, note)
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
    'ok', true, 'already_processed', false, 'fee_minor', fee,
    'net_minor', net, 'deposit_id', deposit_id, 'ai_debt_recovered', recovered_debt
  );
end;
$function$;
