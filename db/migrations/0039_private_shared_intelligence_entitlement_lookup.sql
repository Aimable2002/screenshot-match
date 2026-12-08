-- Keep customer subscription records private while exposing a scoped entitlement check.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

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
      and sp.entitlements @> '{"shared_intelligence": true}'::jsonb
  );
$$;

revoke all on function private.kaliza_has_shared_intelligence_access() from public, anon;
grant execute on function private.kaliza_has_shared_intelligence_access() to authenticated;

create or replace function public.kaliza_has_shared_intelligence_access()
returns boolean
language sql
stable
security invoker
set search_path = public, private, pg_temp
as $$
  select private.kaliza_has_shared_intelligence_access();
$$;

revoke all on function public.kaliza_has_shared_intelligence_access() from public, anon;
grant execute on function public.kaliza_has_shared_intelligence_access() to authenticated;
