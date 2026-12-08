-- Privacy-preserving, opt-in cross-business intelligence.
-- Only aggregate campaign-rate benchmarks are published; source rows remain tenant-scoped.

alter table public.platform_config
  add column if not exists intelligence_enabled boolean not null default false,
  add column if not exists intelligence_min_businesses integer not null default 5
    check (intelligence_min_businesses >= 3 and intelligence_min_businesses <= 1000),
  add column if not exists intelligence_min_campaign_days integer not null default 7
    check (intelligence_min_campaign_days >= 1 and intelligence_min_campaign_days <= 365),
  add column if not exists intelligence_lookback_days integer not null default 90
    check (intelligence_lookback_days between 7 and 730),
  add column if not exists intelligence_pattern_ttl_days integer not null default 30
    check (intelligence_pattern_ttl_days between 1 and 180);

create table if not exists public.business_intelligence_preferences (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  share_anonymized_campaign_data boolean not null default false,
  consent_version text,
  consented_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint business_intelligence_consent_state check (
    (share_anonymized_campaign_data = false)
    or (consented_at is not null and consent_version is not null and revoked_at is null)
  )
);
alter table public.business_intelligence_preferences enable row level security;
grant select, insert, update on public.business_intelligence_preferences to authenticated;
grant all on public.business_intelligence_preferences to service_role;

create policy "owners read intelligence preferences"
  on public.business_intelligence_preferences for select to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));
create policy "owners create intelligence preferences"
  on public.business_intelligence_preferences for insert to authenticated
  with check (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));
create policy "owners update intelligence preferences"
  on public.business_intelligence_preferences for update to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));

create table if not exists public.intelligence_patterns (
  id uuid primary key default gen_random_uuid(),
  business_type_key text not null,
  campaign_objective text not null,
  metric_key text not null check (metric_key in (
    'click_through_rate_percent',
    'click_to_result_rate_percent',
    'average_frequency'
  )),
  sample_businesses integer not null check (sample_businesses >= 3),
  sample_campaigns integer not null check (sample_campaigns > 0),
  sample_days integer not null check (sample_days > 0),
  lower_quartile numeric(18,6),
  median_value numeric(18,6) not null,
  upper_quartile numeric(18,6),
  period_start date not null,
  period_end date not null,
  published boolean not null default false,
  refreshed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  created_at timestamptz not null default now(),
  unique (business_type_key, campaign_objective, metric_key),
  check (period_start <= period_end)
);
create index if not exists intelligence_patterns_public_idx
  on public.intelligence_patterns (business_type_key, campaign_objective, metric_key)
  where published = true;
alter table public.intelligence_patterns enable row level security;
grant select on public.intelligence_patterns to authenticated;
grant all on public.intelligence_patterns to service_role;
create policy "authenticated users read published aggregate patterns"
  on public.intelligence_patterns for select to authenticated
  using (published = true and expires_at > now());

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
    join public.business_intelligence_preferences pref
      on pref.business_id = b.id
     and pref.share_anonymized_campaign_data = true
     and pref.revoked_at is null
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
    sample_businesses, sample_campaigns, sample_days,
    lower_quartile, median_value, upper_quartile,
    period_start, period_end, published, refreshed_at, expires_at
  )
  select
    business_type_key, campaign_objective, metric_key,
    sample_businesses, sample_campaigns, sample_days,
    lower_quartile, median_value, upper_quartile,
    current_date - v_lookback, current_date, true, now(), now() + make_interval(days => v_ttl)
  from aggregates
  on conflict (business_type_key, campaign_objective, metric_key)
  do update set
    sample_businesses = excluded.sample_businesses,
    sample_campaigns = excluded.sample_campaigns,
    sample_days = excluded.sample_days,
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

revoke all on function public.refresh_intelligence_patterns() from public, anon, authenticated;
grant execute on function public.refresh_intelligence_patterns() to service_role;

create or replace function public.refresh_intelligence_patterns_after_source_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.refresh_intelligence_patterns();
  return null;
end;
$$;
revoke all on function public.refresh_intelligence_patterns_after_source_change() from public, anon, authenticated;

drop trigger if exists refresh_intelligence_after_consent_change on public.business_intelligence_preferences;
create trigger refresh_intelligence_after_consent_change
  after insert or update of share_anonymized_campaign_data, consent_version, revoked_at
  on public.business_intelligence_preferences
  for each statement execute function public.refresh_intelligence_patterns_after_source_change();

drop trigger if exists refresh_intelligence_after_campaign_metrics on public.campaign_performance;
create trigger refresh_intelligence_after_campaign_metrics
  after insert or update or delete on public.campaign_performance
  for each statement execute function public.refresh_intelligence_patterns_after_source_change();

drop trigger if exists refresh_intelligence_after_config_change on public.platform_config;
create trigger refresh_intelligence_after_config_change
  after update of intelligence_enabled, intelligence_min_businesses,
    intelligence_min_campaign_days, intelligence_lookback_days, intelligence_pattern_ttl_days
  on public.platform_config
  for each statement execute function public.refresh_intelligence_patterns_after_source_change();
