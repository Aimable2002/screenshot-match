-- Universal contribution with paid-only shared-intelligence access.
-- Campaign observations from eligible businesses contribute regardless of plan.
-- Published cross-business aggregates are visible only to paid plans explicitly entitled to them.

create index if not exists subscriptions_shared_intelligence_lookup_idx
  on public.subscriptions (user_id, status, current_period_end);

create or replace function public.kaliza_has_shared_intelligence_access()
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.subscriptions s
    join public.subscription_plans sp on sp.id = s.plan_id
    where s.user_id = (select auth.uid())
      and s.status = 'active'
      and s.current_period_end > now()
      and sp.active = true
      and sp.entitlements @> '{"shared_intelligence": true}'::jsonb
  );
$$;

revoke all on function public.kaliza_has_shared_intelligence_access() from public, anon;
grant execute on function public.kaliza_has_shared_intelligence_access() to authenticated;

drop policy if exists "authenticated users read published aggregate patterns"
  on public.intelligence_patterns;
create policy "paid entitled users read published aggregate patterns"
  on public.intelligence_patterns
  for select to authenticated
  using (
    published = true
    and expires_at > now()
    and (select public.kaliza_has_shared_intelligence_access())
  );

-- The former per-business opt-in table is now legacy-only. Customers cannot
-- disable contribution through this table or bypass the universal service policy.
drop policy if exists "owners create intelligence preferences"
  on public.business_intelligence_preferences;
drop policy if exists "owners update intelligence preferences"
  on public.business_intelligence_preferences;
drop policy if exists "owners read intelligence preferences"
  on public.business_intelligence_preferences;
revoke all on public.business_intelligence_preferences from anon, authenticated;
drop trigger if exists refresh_intelligence_after_consent_change
  on public.business_intelligence_preferences;

create or replace function public.refresh_intelligence_patterns()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_enabled boolean;
  v_min_businesses integer;
  v_min_days integer;
  v_lookback integer;
  v_ttl integer;
  v_rows integer := 0;
begin
  select intelligence_enabled, intelligence_min_businesses,
         intelligence_min_campaign_days, intelligence_lookback_days,
         intelligence_pattern_ttl_days
    into v_enabled, v_min_businesses, v_min_days, v_lookback, v_ttl
  from public.platform_config
  where id = true;

  update public.intelligence_patterns set published = false;

  if not coalesce(v_enabled, false) then
    return 0;
  end if;

  with business_rollup as (
    select
      b.id as business_id,
      lower(trim(b.business_type)) as business_type_key,
      coalesce(nullif(lower(trim(c.objective)), ''), 'unspecified') as campaign_objective,
      count(distinct cp.date)::integer as sample_days,
      count(distinct c.id)::integer as sample_campaigns,
      sum(coalesce(cp.impressions, 0))::numeric as impressions,
      sum(coalesce(cp.clicks, 0))::numeric as clicks,
      sum(coalesce(cp.results, 0))::numeric as results,
      avg(cp.frequency)::numeric as average_frequency
    from public.businesses b
join public.campaigns c on c.business_id = b.id
    join public.campaign_performance cp
      on cp.campaign_id = c.id
     and cp.business_id = b.id
     and cp.date >= current_date - v_lookback
    where nullif(trim(b.business_type), '') is not null
    group by b.id, lower(trim(b.business_type)),
      coalesce(nullif(lower(trim(c.objective)), ''), 'unspecified')
  ),
  metric_rows as (
    select business_id, business_type_key, campaign_objective,
      'click_through_rate_percent'::text as metric_key,
      (clicks / nullif(impressions, 0)) * 100 as metric_value,
      sample_campaigns, sample_days
    from business_rollup
    where impressions > 0 and sample_days >= v_min_days
    union all
    select business_id, business_type_key, campaign_objective,
      'click_to_result_rate_percent'::text,
      (results / nullif(clicks, 0)) * 100,
      sample_campaigns, sample_days
    from business_rollup
    where clicks > 0 and sample_days >= v_min_days
    union all
    select business_id, business_type_key, campaign_objective,
      'average_frequency'::text,
      average_frequency,
      sample_campaigns, sample_days
    from business_rollup
    where average_frequency is not null and sample_days >= v_min_days
  ),
  aggregates as (
    select
      business_type_key,
      campaign_objective,
      metric_key,
      count(*)::integer as sample_businesses,
      sum(sample_campaigns)::integer as sample_campaigns,
      sum(sample_days)::integer as sample_days,
      percentile_cont(0.25) within group (order by metric_value)::numeric as lower_quartile,
      percentile_cont(0.50) within group (order by metric_value)::numeric as median_value,
      percentile_cont(0.75) within group (order by metric_value)::numeric as upper_quartile
    from metric_rows
    where metric_value is not null
    group by business_type_key, campaign_objective, metric_key
    having count(*) >= v_min_businesses
  )
  insert into public.intelligence_patterns (
    business_type_key, campaign_objective, metric_key,
    sample_businesses, sample_campaigns, sample_days, minimum_days_per_business,
    lower_quartile, median_value, upper_quartile,
    period_start, period_end, published, refreshed_at, expires_at
  )
  select
    business_type_key, campaign_objective, metric_key,
    sample_businesses, sample_campaigns, sample_days, v_min_days,
    lower_quartile, median_value, upper_quartile,
    current_date - v_lookback, current_date, true, now(), now() + make_interval(days => v_ttl)
  from aggregates
  on conflict (business_type_key, campaign_objective, metric_key)
  do update set
    sample_businesses = excluded.sample_businesses,
    sample_campaigns = excluded.sample_campaigns,
    sample_days = excluded.sample_days,
    minimum_days_per_business = excluded.minimum_days_per_business,
    lower_quartile = excluded.lower_quartile,
    median_value = excluded.median_value,
    upper_quartile = excluded.upper_quartile,
    period_start = excluded.period_start,
    period_end = excluded.period_end,
    published = true,
    refreshed_at = now(),
    expires_at = now() + make_interval(days => v_ttl);

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

comment on function public.kaliza_has_shared_intelligence_access() is
  'Returns true only for the current authenticated user with an active, unexpired subscription plan whose entitlements include shared_intelligence=true.';
comment on table public.business_intelligence_preferences is
  'Legacy migration table. Universal contribution is enforced by the shared intelligence aggregation pipeline; end users cannot change contribution preferences.';
comment on column public.subscription_plans.entitlements is
  'Server-enforced feature entitlements. Use {"shared_intelligence": true} to grant access to premium cross-business intelligence.';

select public.refresh_intelligence_patterns();
