-- Campaign-level AI monitoring and owner-visible intervention permissions.
alter table public.platform_config
  add column if not exists campaign_agent_monitor_interval_hours integer not null default 6
    check (campaign_agent_monitor_interval_hours between 1 and 168);

alter table public.campaigns
  add column if not exists last_agent_monitor_at timestamptz;

create table if not exists public.campaign_agent_permissions (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  monitoring_enabled boolean not null default true,
  allow_agent_pause boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.campaign_agent_permissions enable row level security;
grant select, insert, update on public.campaign_agent_permissions to authenticated;
grant all on public.campaign_agent_permissions to service_role;

create policy "business owners read campaign agent permissions"
  on public.campaign_agent_permissions for select to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));

create policy "business owners create campaign agent permissions"
  on public.campaign_agent_permissions for insert to authenticated
  with check (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));

create policy "business owners update campaign agent permissions"
  on public.campaign_agent_permissions for update to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));

create table if not exists public.campaign_monitoring_runs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued','processing','completed','approval_required','failed','needs_attention')),
  scheduled_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  lease_expires_at timestamptz,
  metrics_snapshot jsonb not null default '{}'::jsonb,
  analysis jsonb not null default '{}'::jsonb,
  decision text check (decision is null or decision in ('continue','pause','recommend','approval_required','insufficient_data')),
  action_taken text,
  approval_status text not null default 'not_required'
    check (approval_status in ('not_required','pending','approved','rejected')),
  proposed_action jsonb not null default '{}'::jsonb,
  provider_model text,
  provider_request_id text,
  provider_cost_usd numeric(18,8),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_monitoring_runs_business_created_idx
  on public.campaign_monitoring_runs (business_id, created_at desc);
create index if not exists campaign_monitoring_runs_queue_idx
  on public.campaign_monitoring_runs (status, scheduled_at)
  where status in ('queued','processing');
create unique index if not exists campaign_monitoring_one_open_run_per_campaign_idx
  on public.campaign_monitoring_runs (campaign_id)
  where status in ('queued','processing');

alter table public.campaign_monitoring_runs enable row level security;
grant select on public.campaign_monitoring_runs to authenticated;
grant all on public.campaign_monitoring_runs to service_role;

create policy "business owners read campaign monitoring history"
  on public.campaign_monitoring_runs for select to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = (select auth.uid())
  ));

comment on column public.platform_config.campaign_agent_monitor_interval_hours is
  'Global interval at which the background campaign agent analyzes each active campaign.';
comment on column public.campaign_agent_permissions.allow_agent_pause is
  'Owner-visible permission for the agent to pause an underperforming campaign to protect remaining advertising funds. Defaults to enabled.';
comment on table public.campaign_monitoring_runs is
  'Durable per-campaign background analysis, intervention, report and approval history. Provider AI costs are tracked internally and are not charged as customer AI credits.';
