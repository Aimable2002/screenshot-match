-- A zero-priced Free plan can never grant premium shared intelligence,
-- even if an entitlement is accidentally enabled in its JSON configuration.
create or replace function private.kaliza_has_shared_intelligence_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.subscriptions s
    join public.subscription_plans sp on sp.id = s.plan_id
    where s.user_id = auth.uid()
      and s.status = 'active'
      and s.current_period_end > now()
      and sp.active = true
      and sp.price_minor > 0
      and sp.entitlements @> '{"shared_intelligence": true}'::jsonb
  );
$$;
