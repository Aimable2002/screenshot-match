-- Normalize the active Kaliza catalogue to USD.
-- Reference conversion: 1 RWF = 0.0006743 USD (2026-12-12 mid-market).
-- Existing paid subscriptions, payment intents and historical purchase snapshots are intentionally untouched.
do $$
begin
  if exists (
    select 1 from public.subscription_plans
    where active = true and currency = 'RWF'
      and not (
        (code = 'campaign_starter_2026' and price_minor = 10000) or
        (code = 'starter_2026' and price_minor = 35000) or
        (code = 'growth_2026' and price_minor = 75000) or
        (code = 'business_2026' and price_minor = 100000) or
        (code = 'business_plus_2026' and price_minor = 200000)
      )
  ) then
    raise exception 'Active RWF subscription catalogue differs from the reviewed conversion set; aborting.';
  end if;
  if (select count(*) from public.subscription_plans where active = true and currency = 'RWF') <> 5 then
    raise exception 'Expected exactly five active RWF subscription plans; aborting.';
  end if;
end $$;

update public.subscription_plans
set price_minor = case code
    when 'campaign_starter_2026' then 674
    when 'starter_2026' then 2360
    when 'growth_2026' then 5057
    when 'business_2026' then 6743
    when 'business_plus_2026' then 13486
  end,
  currency = 'USD',
  currency_precision = 2,
  pricing_version = coalesce(pricing_version, 1) + 1,
  updated_at = now()
where active = true and currency = 'RWF'
  and code in ('campaign_starter_2026','starter_2026','growth_2026','business_2026','business_plus_2026');

alter table public.subscription_plans
  drop constraint if exists subscription_plans_currency_usd_only;
alter table public.subscription_plans
  add constraint subscription_plans_currency_usd_only
  check (currency = 'USD' and currency_precision = 2);

alter table public.ai_credit_packages
  drop constraint if exists ai_credit_packages_currency_usd_only;
alter table public.ai_credit_packages
  add constraint ai_credit_packages_currency_usd_only
  check (currency = 'USD' and currency_precision = 2);

update public.platform_config
set currency = 'USD', currency_precision = 2
where id = true;
