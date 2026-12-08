-- Business-scoped growth opportunity, experiment and learning engine.
-- No campaign history is required to create opportunities or plan experiments.
-- Learning patterns are generated only from completed, evidence-backed experiments
-- within the same business. Cross-business sharing remains separately consent-gated.

alter table public.platform_config
  add column if not exists learning_min_completed_experiments integer not null default 3
    check (learning_min_completed_experiments between 2 and 100),
  add column if not exists learning_min_confidence numeric(4,3) not null default 0.700
    check (learning_min_confidence between 0.500 and 1.000),
  add column if not exists learning_pattern_ttl_days integer not null default 90
    check (learning_pattern_ttl_days between 7 and 730);

create table if not exists public.growth_opportunities (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 160),
  summary text not null default '' check (char_length(summary) <= 2000),
  hypothesis text not null check (char_length(hypothesis) between 3 and 3000),
  recommended_action text not null default '' check (char_length(recommended_action) <= 3000),
  category text not null default 'growth' check (char_length(category) between 2 and 80),
  priority smallint not null default 3 check (priority between 1 and 5),
  confidence numeric(4,3) not null default 0.500 check (confidence between 0 and 1),
  evidence_type text not null default 'hypothesis'
    check (evidence_type in ('business_context','provider_observation','external_research','owner_input','hypothesis')),
  evidence_summary text not null default '' check (char_length(evidence_summary) <= 3000),
  evidence jsonb not null default '{}'::jsonb,
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) between 1 and 200),
  status text not null default 'identified'
    check (status in ('identified','reviewing','accepted','testing','implemented','dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, business_id)
);
create index if not exists growth_opportunities_business_status_idx
  on public.growth_opportunities (business_id, status, priority desc, updated_at desc);
create index if not exists growth_opportunities_created_by_idx
  on public.growth_opportunities (created_by);
create unique index if not exists growth_opportunities_idempotency_idx
  on public.growth_opportunities (idempotency_key) where idempotency_key is not null;
alter table public.growth_opportunities enable row level security;
grant select, insert, update, delete on public.growth_opportunities to authenticated;
grant all on public.growth_opportunities to service_role;

create policy "business owners read growth opportunities"
  on public.growth_opportunities for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy "business owners create growth opportunities"
  on public.growth_opportunities for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()))
  );
create policy "business owners update growth opportunities"
  on public.growth_opportunities for update to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())))
  with check (
    created_by = (select auth.uid())
    and exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()))
  );
create policy "business owners delete growth opportunities"
  on public.growth_opportunities for delete to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));

create table if not exists public.growth_experiments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  opportunity_id uuid,
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) between 1 and 200),
  created_by uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 160),
  hypothesis text not null check (char_length(hypothesis) between 3 and 3000),
  experiment_type text not null default 'marketing_test' check (char_length(experiment_type) between 2 and 80),
  intervention text not null default '' check (char_length(intervention) <= 3000),
  success_metric text not null default '' check (char_length(success_metric) <= 300),
  baseline_value numeric,
  target_value numeric,
  observed_value numeric,
  status text not null default 'planned'
    check (status in ('planned','running','completed','cancelled')),
  outcome text check (outcome in ('success','mixed','no_effect','negative','inconclusive')),
  evidence_source text not null default 'hypothesis'
    check (evidence_source in ('provider_observation','owner_reported','manual_observation','external_research','hypothesis')),
  evidence_summary text not null default '' check (char_length(evidence_summary) <= 3000),
  confidence numeric(4,3) not null default 0.500 check (confidence between 0 and 1),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint growth_experiment_opportunity_business_fk
    foreign key (opportunity_id, business_id)
    references public.growth_opportunities(id, business_id) on delete set null (opportunity_id),
  constraint completed_growth_experiment_has_outcome
    check (status <> 'completed' or (outcome is not null and completed_at is not null))
);
create index if not exists growth_experiments_business_status_idx
  on public.growth_experiments (business_id, status, updated_at desc);
create index if not exists growth_experiments_learning_idx
  on public.growth_experiments (business_id, experiment_type, evidence_source, status);
create index if not exists growth_experiments_created_by_idx
  on public.growth_experiments (created_by);
create index if not exists growth_experiments_opportunity_business_idx
  on public.growth_experiments (opportunity_id, business_id)
  where opportunity_id is not null;
create unique index if not exists growth_experiments_idempotency_idx
  on public.growth_experiments (idempotency_key) where idempotency_key is not null;
alter table public.growth_experiments enable row level security;
grant select, insert, update, delete on public.growth_experiments to authenticated;
grant all on public.growth_experiments to service_role;

create policy "business owners read growth experiments"
  on public.growth_experiments for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy "business owners create growth experiments"
  on public.growth_experiments for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()))
  );
create policy "business owners update growth experiments"
  on public.growth_experiments for update to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())))
  with check (
    created_by = (select auth.uid())
    and exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()))
  );
create policy "business owners delete growth experiments"
  on public.growth_experiments for delete to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));

create table if not exists public.business_learning_patterns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  experiment_type text not null,
  evidence_source text not null
    check (evidence_source in ('provider_observation','owner_reported','manual_observation')),
  sample_size integer not null check (sample_size >= 2),
  positive_count integer not null check (positive_count >= 0),
  mixed_count integer not null check (mixed_count >= 0),
  negative_count integer not null check (negative_count >= 0),
  inconclusive_count integer not null check (inconclusive_count >= 0),
  positive_rate numeric(6,4) not null check (positive_rate between 0 and 1),
  average_confidence numeric(4,3) not null check (average_confidence between 0 and 1),
  refreshed_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (business_id, experiment_type, evidence_source)
);
create index if not exists business_learning_patterns_owner_idx
  on public.business_learning_patterns (business_id, expires_at);
alter table public.business_learning_patterns enable row level security;
grant select on public.business_learning_patterns to authenticated;
grant all on public.business_learning_patterns to service_role;
create policy "business owners read own learning patterns"
  on public.business_learning_patterns for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));

create or replace function public.refresh_business_learning_patterns(p_business_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_min_samples integer;
  v_min_confidence numeric;
  v_ttl integer;
  v_rows integer := 0;
begin
  select learning_min_completed_experiments, learning_min_confidence, learning_pattern_ttl_days
    into v_min_samples, v_min_confidence, v_ttl
  from public.platform_config where id = true;

  delete from public.business_learning_patterns where business_id = p_business_id;

  insert into public.business_learning_patterns (
    business_id, experiment_type, evidence_source, sample_size,
    positive_count, mixed_count, negative_count, inconclusive_count,
    positive_rate, average_confidence, refreshed_at, expires_at
  )
  select
    e.business_id,
    lower(trim(e.experiment_type)),
    e.evidence_source,
    count(*)::integer,
    count(*) filter (where e.outcome = 'success')::integer,
    count(*) filter (where e.outcome = 'mixed')::integer,
    count(*) filter (where e.outcome in ('no_effect','negative'))::integer,
    count(*) filter (where e.outcome = 'inconclusive')::integer,
    (count(*) filter (where e.outcome = 'success'))::numeric / nullif(count(*), 0),
    avg(e.confidence)::numeric,
    now(),
    now() + make_interval(days => v_ttl)
  from public.growth_experiments e
  where e.business_id = p_business_id
    and e.status = 'completed'
    and e.outcome is not null
    and e.evidence_source in ('provider_observation','owner_reported','manual_observation')
  group by e.business_id, lower(trim(e.experiment_type)), e.evidence_source
  having count(*) >= v_min_samples
     and avg(e.confidence) >= v_min_confidence;

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;
revoke all on function public.refresh_business_learning_patterns(uuid) from public, anon, authenticated;
grant execute on function public.refresh_business_learning_patterns(uuid) to service_role;

create or replace function public.refresh_business_learning_patterns_after_experiment_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_business_learning_patterns(old.business_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.business_id is distinct from new.business_id then
    perform public.refresh_business_learning_patterns(old.business_id);
  end if;
  perform public.refresh_business_learning_patterns(new.business_id);
  return new;
end;
$$;
revoke all on function public.refresh_business_learning_patterns_after_experiment_change() from public, anon, authenticated;

drop trigger if exists refresh_business_learning_patterns_on_experiment_change on public.growth_experiments;
create trigger refresh_business_learning_patterns_on_experiment_change
  after insert or update or delete on public.growth_experiments
  for each row execute function public.refresh_business_learning_patterns_after_experiment_change();

create or replace function public.refresh_business_learning_patterns_after_config_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare item record;
begin
  for item in select distinct business_id from public.growth_experiments loop
    perform public.refresh_business_learning_patterns(item.business_id);
  end loop;
  return new;
end;
$$;
revoke all on function public.refresh_business_learning_patterns_after_config_change() from public, anon, authenticated;

drop trigger if exists refresh_business_learning_patterns_on_config_change on public.platform_config;
create trigger refresh_business_learning_patterns_on_config_change
  after update of learning_min_completed_experiments, learning_min_confidence, learning_pattern_ttl_days
  on public.platform_config
  for each row execute function public.refresh_business_learning_patterns_after_config_change();
