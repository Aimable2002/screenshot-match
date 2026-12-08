-- Kaliza operational engine: payment intents, AI credits, subscriptions,
-- campaigns, withdrawals, business knowledge, artifacts and notifications.
-- Apply after 0001_core.sql and 0002_business_agent_memory.sql.

alter table public.platform_config
  add column if not exists daily_free_ai_credits integer not null default 5 check (daily_free_ai_credits >= 0),
  add column if not exists server_timezone text not null default 'Africa/Kigali',
  add column if not exists ai_credit_value_usd numeric(18,8) not null default 0.01 check (ai_credit_value_usd > 0),
  add column if not exists ai_retail_markup numeric(10,4) not null default 3 check (ai_retail_markup >= 1),
  add column if not exists ai_input_cost_per_million_usd numeric(18,8),
  add column if not exists ai_output_cost_per_million_usd numeric(18,8),
  add column if not exists image_default_model text,
  add column if not exists ai_max_reservation_credits integer not null default 50 check (ai_max_reservation_credits > 0),
  add column if not exists currency_precision smallint not null default 2 check (currency_precision between 0 and 8),
  add column if not exists meta_currency_minor_unit_factor integer not null default 100 check (meta_currency_minor_unit_factor > 0),
  add column if not exists campaign_default_duration_days integer not null default 7 check (campaign_default_duration_days between 1 and 90),
  add column if not exists ai_task_max_tokens integer not null default 1200 check (ai_task_max_tokens between 128 and 32000),
  add column if not exists agent_enabled boolean not null default false,
  add column if not exists payments_enabled boolean not null default false,
  add column if not exists meta_execution_enabled boolean not null default false,
  add column if not exists notifications_enabled boolean not null default false,
  add column if not exists subscription_policy jsonb not null default '{"billing_period":"monthly","grace_days":3}'::jsonb,
  add column if not exists ai_refund_policy text not null default 'full_on_provider_failure'
    check (ai_refund_policy in ('full_on_provider_failure','no_refund','admin_review')),
  add column if not exists business_artifact_max_text_chars integer not null default 250000 check (business_artifact_max_text_chars between 1000 and 250000),
  add column if not exists business_artifact_embedding_max_chars integer not null default 30000 check (business_artifact_embedding_max_chars between 1000 and 50000);

create table if not exists public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  purpose text not null check (purpose in ('ad_deposit','ai_topup','subscription')),
  payment_method text not null check (payment_method in ('card','stablecoin')),
  amount_minor bigint not null check (amount_minor > 0),
  currency_precision smallint not null default 2 check (currency_precision between 0 and 8),
  currency text not null,
  credit_amount integer check (credit_amount is null or credit_amount > 0),
  subscription_plan_id uuid,
  reference text not null unique,
  provider text not null default 'flutterwave' check (provider = 'flutterwave'),
  provider_charge_id text,
  provider_order_id text,
  checkout_url text,
  provider_status text,
  status text not null default 'pending' check (status in ('pending','processing','succeeded','failed','expired','cancelled')),
  fee_rate numeric(6,5),
  fee_minor bigint,
  net_minor bigint,
  provider_payload jsonb not null default '{}'::jsonb,
  expires_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((purpose = 'ad_deposit' and business_id is not null) or purpose <> 'ad_deposit')
);
create index if not exists payment_intents_user_created_idx on public.payment_intents(user_id, created_at desc);
create index if not exists payment_intents_business_created_idx on public.payment_intents(business_id, created_at desc);
alter table public.payment_intents enable row level security;
grant select on public.payment_intents to authenticated;
grant all on public.payment_intents to service_role;
create policy "owners read own payment intents" on public.payment_intents for select to authenticated
  using (user_id = auth.uid());

create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text,
  price_minor bigint not null check (price_minor >= 0),
  currency text not null default 'USD',
  billing_period text not null default 'monthly' check (billing_period in ('monthly','yearly')),
  included_credits integer not null default 0 check (included_credits >= 0),
  entitlements jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.subscription_plans enable row level security;
grant select on public.subscription_plans to authenticated, anon;
grant all on public.subscription_plans to service_role;
create policy "public reads active plans" on public.subscription_plans for select to authenticated, anon using (active);
create policy "admins manage plans" on public.subscription_plans for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

alter table public.payment_intents
  add constraint payment_intents_plan_fk foreign key (subscription_plan_id)
  references public.subscription_plans(id) on delete restrict;


-- Admin-defined one-time AI credit bundles. Clients cannot choose their own credit amount.
create table if not exists public.ai_credit_packages (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text,
  price_minor bigint not null check (price_minor > 0),
  currency text not null default 'USD',
  currency_precision smallint not null default 2 check (currency_precision between 0 and 8),
  credits integer not null check (credits > 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ai_credit_packages enable row level security;
grant select on public.ai_credit_packages to authenticated,anon;
grant all on public.ai_credit_packages to service_role;
create policy "public reads active credit packages" on public.ai_credit_packages for select to authenticated,anon using (active);
create policy "admins manage credit packages" on public.ai_credit_packages for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

alter table public.subscription_plans
  add column if not exists flutterwave_plan_id text,
  add column if not exists currency_precision smallint not null default 2 check (currency_precision between 0 and 8);
alter table public.payment_intents
  add column if not exists package_id uuid references public.ai_credit_packages(id) on delete restrict,
  add column if not exists provider_version text not null default 'v4' check (provider_version in ('v3','v4')),
  add column if not exists request_id uuid;
create unique index if not exists payment_intents_request_id_idx on public.payment_intents(request_id) where request_id is not null;


create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  provider text not null default 'flutterwave',
  provider_subscription_id text,
  provider_customer_id text,
  status text not null default 'pending' check (status in ('pending','active','past_due','cancelled','expired')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_user_status_idx on public.subscriptions(user_id,status);
create unique index if not exists subscriptions_one_active_per_user_idx on public.subscriptions(user_id) where status='active';
create unique index if not exists subscriptions_provider_id_idx on public.subscriptions(provider_subscription_id) where provider_subscription_id is not null;
alter table public.subscriptions add column if not exists provider_plan_id text;
alter table public.subscriptions add column if not exists customer_email text;
alter table public.subscriptions add column if not exists currency text;
alter table public.subscriptions add column if not exists amount_minor bigint;
alter table public.subscriptions add column if not exists currency_precision smallint not null default 2 check (currency_precision between 0 and 8);
alter table public.subscriptions enable row level security;
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;
create policy "users read own subscriptions" on public.subscriptions for select to authenticated using (user_id = auth.uid());

create table if not exists public.ai_credit_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  daily_credits_remaining integer not null default 0 check (daily_credits_remaining >= 0),
  daily_reset_on date,
  subscription_credits bigint not null default 0 check (subscription_credits >= 0),
  purchased_credits bigint not null default 0 check (purchased_credits >= 0),
  reserved_credits bigint not null default 0 check (reserved_credits >= 0),
  updated_at timestamptz not null default now()
);
alter table public.ai_credit_accounts enable row level security;
grant select on public.ai_credit_accounts to authenticated;
grant all on public.ai_credit_accounts to service_role;
create policy "users read own credit account" on public.ai_credit_accounts for select to authenticated using (user_id = auth.uid());

create table if not exists public.ai_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  business_id uuid not null references public.businesses(id) on delete restrict,
  task_id text not null,
  reserved_credits integer not null check (reserved_credits > 0),
  daily_bucket integer not null default 0,
  subscription_bucket integer not null default 0,
  purchased_bucket integer not null default 0,
  status text not null default 'reserved' check (status in ('reserved','settled','released')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique(user_id,task_id)
);
create index if not exists ai_credit_reservations_pending_idx on public.ai_credit_reservations(status,created_at);
alter table public.ai_credit_reservations enable row level security;
grant select on public.ai_credit_reservations to authenticated;
grant all on public.ai_credit_reservations to service_role;
create policy "users read own credit reservations" on public.ai_credit_reservations for select to authenticated using (user_id = auth.uid());

create table if not exists public.ai_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  business_id uuid references public.businesses(id) on delete restrict,
  reservation_id uuid references public.ai_credit_reservations(id),
  bucket text not null check (bucket in ('daily','subscription','purchased','adjustment')),
  entry_type text not null check (entry_type in ('daily_grant','subscription_grant','topup','reserve','consume','release','refund','adjustment','expiry')),
  amount integer not null,
  idempotency_key text not null unique,
  note text,
  created_at timestamptz not null default now()
);
alter table public.ai_credit_ledger enable row level security;
grant select on public.ai_credit_ledger to authenticated;
grant all on public.ai_credit_ledger to service_role;
create policy "users read own credit ledger" on public.ai_credit_ledger for select to authenticated using (user_id = auth.uid());

create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  business_id uuid not null references public.businesses(id) on delete restrict,
  reservation_id uuid references public.ai_credit_reservations(id),
  task_id text not null,
  task_type text not null,
  provider text not null default 'openrouter',
  provider_model text,
  provider_request_id text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  provider_cost_usd numeric(18,10) not null default 0,
  retail_value_usd numeric(18,10) not null default 0,
  credits_charged integer not null default 0,
  status text not null check (status in ('succeeded','failed','refunded')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(provider_request_id)
);
alter table public.ai_usage_events enable row level security;
grant select on public.ai_usage_events to authenticated;
grant all on public.ai_usage_events to service_role;
create policy "users read own usage" on public.ai_usage_events for select to authenticated using (user_id = auth.uid());

create table if not exists public.business_knowledge (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  category text not null,
  knowledge_key text not null,
  value jsonb not null,
  confidence numeric(4,3) not null default 1 check (confidence between 0 and 1),
  fact_status text not null default 'confirmed' check (fact_status in ('confirmed','assumption','needs_confirmation','conflicted','stale')),
  source_type text not null check (source_type in ('onboarding','conversation','document','campaign','owner_correction','system')),
  source_id text,
  version integer not null default 1,
  supersedes_id uuid references public.business_knowledge(id),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists business_knowledge_lookup_idx on public.business_knowledge(business_id,category,knowledge_key,updated_at desc);
alter table public.business_knowledge enable row level security;
grant select on public.business_knowledge to authenticated;
grant all on public.business_knowledge to service_role;
create policy "owners read business knowledge" on public.business_knowledge for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

create table if not exists public.business_artifacts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  byte_size bigint not null check (byte_size >= 0),
  extracted_text text,
  processing_status text not null default 'pending' check (processing_status in ('pending','processing','ready','failed')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.business_artifacts enable row level security;
grant select, insert on public.business_artifacts to authenticated;
grant all on public.business_artifacts to service_role;
create policy "owners read business artifacts" on public.business_artifacts for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
create policy "owners register business artifacts" on public.business_artifacts for insert to authenticated
  with check (uploaded_by=auth.uid() and exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  created_by uuid not null references auth.users(id) on delete restrict,
  provider text not null default 'superclerk' check (provider='superclerk'),
  provider_campaign_id text,
  name text not null,
  objective text not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','paused','active','completed','failed')),
  pause_reason text,
  manually_paused boolean not null default false,
  budget_minor bigint not null check (budget_minor > 0),
  reserved_minor bigint not null default 0 check (reserved_minor >= 0),
  currency text not null default 'USD',
  provider_data jsonb not null default '{}'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider_campaign_id)
);
alter table public.campaigns add column if not exists request_id uuid;
create unique index if not exists campaigns_request_id_idx on public.campaigns(request_id) where request_id is not null;
create index if not exists campaigns_business_status_idx on public.campaigns(business_id,status);
alter table public.campaigns enable row level security;
grant select on public.campaigns to authenticated;
grant all on public.campaigns to service_role;
create policy "owners read business campaigns" on public.campaigns for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
-- Atomically reserve the requested campaign budget before calling Meta.
create or replace function public.kaliza_reserve_campaign_budget(
  p_business_id uuid,p_user_id uuid,p_request_id uuid,p_name text,p_objective text,p_budget_minor bigint
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  owner_id uuid;
  marketing_state text;
  cfg public.platform_config%rowtype;
  available_minor bigint;
  campaign_id uuid;
  existing_status text;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_request_id is null or p_budget_minor <= 0 or length(trim(p_name)) < 3 then
    raise exception 'invalid campaign request';
  end if;
  select b.owner_id,b.marketing_status into owner_id,marketing_state
    from public.businesses b where b.id=p_business_id for update;
  if owner_id is null or owner_id<>p_user_id then raise exception 'business access denied'; end if;
  if marketing_state in ('withdrawal_pending','provider_pause_pending') then
    raise exception 'marketing is blocked pending withdrawal or pause reconciliation';
  end if;
  select * into cfg from public.platform_config where id=true;
  if not cfg.meta_execution_enabled then raise exception 'Meta execution is disabled by administrator'; end if;
  select id,status into campaign_id,existing_status from public.campaigns
    where business_id=p_business_id and created_by=p_user_id and request_id=p_request_id for update;
  if found then return jsonb_build_object('campaign_id',campaign_id,'existing',true,'status',existing_status); end if;
  select coalesce(sum(case
    when entry_type in ('net_allocation','adjustment','reservation_release') then amount_minor
    when entry_type in ('reservation','ad_spend','withdrawal_freeze','withdrawal_paid') then -amount_minor
    else 0 end),0)
    into available_minor from public.ledger_entries where business_id=p_business_id;
  if available_minor-p_budget_minor < cfg.min_active_balance_minor then
    raise exception 'insufficient available advertising balance';
  end if;
  insert into public.campaigns(
    business_id,created_by,name,objective,status,budget_minor,reserved_minor,currency,request_id
  ) values(
    p_business_id,p_user_id,trim(p_name),p_objective,'draft',p_budget_minor,p_budget_minor,cfg.currency,p_request_id
  ) returning id into campaign_id;
  insert into public.ledger_entries(
    business_id,campaign_id,entry_type,amount_minor,currency,idempotency_key,note
  ) values(
    p_business_id,campaign_id,'reservation',p_budget_minor,cfg.currency,
    'campaign-reservation:'||p_request_id::text,'Campaign lifetime budget reserved before Meta execution'
  );
  return jsonb_build_object('campaign_id',campaign_id,'existing',false,'status','draft');
end $$;
revoke all on function public.kaliza_reserve_campaign_budget(uuid,uuid,uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.kaliza_reserve_campaign_budget(uuid,uuid,uuid,text,text,bigint) to service_role;

create table if not exists public.campaign_performance (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  date date not null,
  impressions bigint not null default 0,
  reach bigint not null default 0,
  clicks bigint not null default 0,
  landing_page_views bigint not null default 0,
  spend_minor bigint not null default 0,
  results bigint not null default 0,
  result_type text,
  frequency numeric(18,6),
  cpc_minor bigint,
  cost_per_result_minor bigint,
  raw_metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(campaign_id,date)
);
alter table public.campaign_performance enable row level security;
grant select on public.campaign_performance to authenticated;
grant all on public.campaign_performance to service_role;
create policy "owners read campaign performance" on public.campaign_performance for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
create table if not exists public.meta_spend_reconciliations (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  spend_date date not null,
  provider_spend_minor bigint not null check (provider_spend_minor >= 0),
  updated_at timestamptz not null default now(),
  unique(campaign_id,spend_date)
);
alter table public.meta_spend_reconciliations enable row level security;
grant select on public.meta_spend_reconciliations to authenticated;
grant all on public.meta_spend_reconciliations to service_role;
create policy "owners read Meta spend reconciliations" on public.meta_spend_reconciliations for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));


create table if not exists public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  requested_minor bigint not null check (requested_minor > 0),
  approved_minor bigint check (approved_minor is null or approved_minor >= 0),
  currency text not null,
  status text not null default 'requested' check (status in ('requested','reconciling','approved','rejected','processing','paid','cancelled')),
  admin_note text,
  payout_reference text,
  requested_at timestamptz not null default now(),
  processed_at timestamptz
);
alter table public.withdrawal_requests add column if not exists request_id uuid;
create unique index if not exists withdrawal_requests_request_id_idx on public.withdrawal_requests(request_id) where request_id is not null;
alter table public.withdrawal_requests enable row level security;
grant select, insert on public.withdrawal_requests to authenticated;
grant all on public.withdrawal_requests to service_role;
create policy "owners read own withdrawals" on public.withdrawal_requests for select to authenticated using (user_id=auth.uid());
create policy "owners request withdrawals" on public.withdrawal_requests for insert to authenticated
  with check (user_id=auth.uid() and exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete cascade,
  channel text not null check (channel in ('in_app','sms')),
  category text not null,
  title text not null,
  body text not null,
  status text not null default 'queued' check (status in ('queued','sent','delivered','failed','read')),
  provider_message_id text,
  idempotency_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  read_at timestamptz
);
create index if not exists notifications_user_created_idx on public.notifications(user_id,created_at desc);
alter table public.notifications enable row level security;
grant select, update on public.notifications to authenticated;
grant all on public.notifications to service_role;
create policy "users read own notifications" on public.notifications for select to authenticated using (user_id=auth.uid());
create policy "users mark own notifications read" on public.notifications for update to authenticated
  using (user_id=auth.uid()) with check (user_id=auth.uid());

create table if not exists public.integration_health (
  provider text primary key check (provider in ('supabase','openrouter','flutterwave','superclerk','bird')),
  status text not null default 'not_configured' check (status in ('healthy','degraded','not_configured','disabled')),
  last_checked_at timestamptz,
  last_success_at timestamptz,
  last_error_code text,
  metadata jsonb not null default '{}'::jsonb
);
alter table public.integration_health enable row level security;
grant select on public.integration_health to authenticated;
grant all on public.integration_health to service_role;
create policy "admins read integration health" on public.integration_health for select to authenticated using (public.has_role(auth.uid(),'admin'));

-- Atomic credit reservation. Daily credits are reset using the configured server timezone.
create or replace function public.kaliza_reserve_ai_credits(
  p_user_id uuid, p_business_id uuid, p_task_id text, p_amount integer
) returns uuid language plpgsql security definer set search_path=public as $$
declare
  cfg public.platform_config%rowtype;
  acct public.ai_credit_accounts%rowtype;
  daily_take integer;
  sub_take integer;
  purchased_take integer;
  reservation_id uuid;
  reset_day date;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_amount <= 0 then raise exception 'invalid reservation amount'; end if;
  if not exists(select 1 from public.businesses where id=p_business_id and owner_id=p_user_id) then
    raise exception 'business access denied';
  end if;
  select * into cfg from public.platform_config where id=true;
  reset_day := (now() at time zone cfg.server_timezone)::date;
  insert into public.ai_credit_accounts(user_id) values(p_user_id) on conflict(user_id) do nothing;
  select * into acct from public.ai_credit_accounts where user_id=p_user_id for update;
  if acct.daily_reset_on is distinct from reset_day then
    update public.ai_credit_accounts set daily_credits_remaining=cfg.daily_free_ai_credits,daily_reset_on=reset_day
      where user_id=p_user_id returning * into acct;
    insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
      values(p_user_id,'daily','daily_grant',cfg.daily_free_ai_credits,'daily:'||p_user_id::text||':'||reset_day::text,'Daily free AI allowance')
      on conflict(idempotency_key) do nothing;
  end if;
  if acct.daily_credits_remaining + acct.subscription_credits + acct.purchased_credits < p_amount then
    raise exception 'insufficient credits';
  end if;
  daily_take := least(acct.daily_credits_remaining,p_amount);
  sub_take := least(acct.subscription_credits,p_amount-daily_take);
  purchased_take := p_amount-daily_take-sub_take;
  update public.ai_credit_accounts set
    daily_credits_remaining=daily_credits_remaining-daily_take,
    subscription_credits=subscription_credits-sub_take,
    purchased_credits=purchased_credits-purchased_take,
    reserved_credits=reserved_credits+p_amount,
    updated_at=now()
  where user_id=p_user_id;
  insert into public.ai_credit_reservations(user_id,business_id,task_id,reserved_credits,daily_bucket,subscription_bucket,purchased_bucket)
    values(p_user_id,p_business_id,p_task_id,p_amount,daily_take,sub_take,purchased_take)
    returning id into reservation_id;
  insert into public.ai_credit_ledger(user_id,business_id,reservation_id,bucket,entry_type,amount,idempotency_key,note)
    values(p_user_id,p_business_id,reservation_id,'adjustment','reserve',-p_amount,'reserve:'||reservation_id::text,'AI task credit reservation');
  return reservation_id;
end $$;
revoke all on function public.kaliza_reserve_ai_credits(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.kaliza_reserve_ai_credits(uuid,uuid,text,integer) to service_role;

create or replace function public.kaliza_release_ai_credits(p_reservation_id uuid,p_reason text default 'Task failed')
returns boolean language plpgsql security definer set search_path=public as $$
declare r public.ai_credit_reservations%rowtype; cfg public.platform_config%rowtype; daily_refund integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  select * into r from public.ai_credit_reservations where id=p_reservation_id for update;
  if not found or r.status <> 'reserved' then return false; end if;
  select * into cfg from public.platform_config where id=true;
  daily_refund := case when r.daily_bucket > 0 and r.created_at at time zone cfg.server_timezone::text >= date_trunc('day',now() at time zone cfg.server_timezone)::timestamp then r.daily_bucket else 0 end;
  update public.ai_credit_accounts set
    daily_credits_remaining=daily_credits_remaining+daily_refund,
    subscription_credits=subscription_credits+r.subscription_bucket,
    purchased_credits=purchased_credits+r.purchased_bucket,
    reserved_credits=greatest(0,reserved_credits-r.reserved_credits),
    updated_at=now()
  where user_id=r.user_id;
  update public.ai_credit_reservations set status='released',settled_at=now() where id=r.id;
  insert into public.ai_credit_ledger(user_id,business_id,reservation_id,bucket,entry_type,amount,idempotency_key,note)
    values(r.user_id,r.business_id,r.id,'adjustment','release',r.reserved_credits,'release:'||r.id::text,p_reason)
    on conflict(idempotency_key) do nothing;
  return true;
end $$;
revoke all on function public.kaliza_release_ai_credits(uuid,text) from public,anon,authenticated;
grant execute on function public.kaliza_release_ai_credits(uuid,text) to service_role;

create or replace function public.kaliza_settle_ai_credits(
  p_reservation_id uuid,p_actual_credits integer,p_provider_model text,p_provider_request_id text,
  p_input_tokens integer,p_output_tokens integer,p_provider_cost_usd numeric,p_retail_value_usd numeric,
  p_task_type text default 'agent'
) returns boolean language plpgsql security definer set search_path=public as $$
declare r public.ai_credit_reservations%rowtype; a public.ai_credit_accounts%rowtype; cfg public.platform_config%rowtype;
  daily_release integer; sub_release integer; purchased_release integer;
  daily_used integer; sub_used integer; purchased_used integer; unspent integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  select * into r from public.ai_credit_reservations where id=p_reservation_id for update;
  if not found or r.status <> 'reserved' then return false; end if;
  if p_actual_credits < 0 or p_actual_credits > r.reserved_credits then raise exception 'actual usage exceeds reserved credits'; end if;
  select * into a from public.ai_credit_accounts where user_id=r.user_id for update;
  select * into cfg from public.platform_config where id=true;
  daily_used := least(r.daily_bucket,p_actual_credits);
  sub_used := least(r.subscription_bucket,greatest(0,p_actual_credits-daily_used));
  purchased_used := greatest(0,p_actual_credits-daily_used-sub_used);
  unspent := r.reserved_credits-p_actual_credits;
  daily_release := case when (now() at time zone cfg.server_timezone)::date = (r.created_at at time zone cfg.server_timezone)::date then r.daily_bucket-daily_used else 0 end;
  sub_release := r.subscription_bucket-sub_used;
  purchased_release := r.purchased_bucket-purchased_used;
  update public.ai_credit_accounts set
    daily_credits_remaining=daily_credits_remaining+daily_release,
    subscription_credits=subscription_credits+sub_release,
    purchased_credits=purchased_credits+purchased_release,
    reserved_credits=greatest(0,reserved_credits-r.reserved_credits),
    updated_at=now()
  where user_id=r.user_id;
  update public.ai_credit_reservations set status='settled',settled_at=now() where id=r.id;
  insert into public.ai_credit_ledger(user_id,business_id,reservation_id,bucket,entry_type,amount,idempotency_key,note)
    values
      (r.user_id,r.business_id,r.id,'adjustment','consume',-p_actual_credits,'consume:'||r.id::text,'Settled AI usage'),
      (r.user_id,r.business_id,r.id,'adjustment','release',unspent,'settlement-release:'||r.id::text,'Unused reserved credits released')
    on conflict(idempotency_key) do nothing;
  insert into public.ai_usage_events(user_id,business_id,reservation_id,task_id,task_type,provider_model,provider_request_id,input_tokens,output_tokens,provider_cost_usd,retail_value_usd,credits_charged,status)
    values(r.user_id,r.business_id,r.id,r.task_id,p_task_type,p_provider_model,p_provider_request_id,greatest(0,p_input_tokens),greatest(0,p_output_tokens),greatest(0,p_provider_cost_usd),greatest(0,p_retail_value_usd),p_actual_credits,'succeeded')
    on conflict(provider_request_id) do nothing;
  return true;
end $$;
revoke all on function public.kaliza_settle_ai_credits(uuid,integer,text,text,integer,integer,numeric,numeric,text) from public,anon,authenticated;
grant execute on function public.kaliza_settle_ai_credits(uuid,integer,text,text,integer,integer,numeric,numeric,text) to service_role;

-- Complete a payment only after server-side provider verification. The transaction is atomic and idempotent.
create or replace function public.kaliza_complete_payment(
  p_payment_intent_id uuid,p_provider_reference text,p_provider_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare p public.payment_intents%rowtype; cfg public.platform_config%rowtype;
  fee bigint; net bigint; deposit_id uuid; credits integer; old_subscription_credits integer; included_credits integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  select * into p from public.payment_intents where id=p_payment_intent_id for update;
  if not found then raise exception 'payment intent not found'; end if;
  if p.status='succeeded' then return jsonb_build_object('ok',true,'already_processed',true); end if;
  if p.status not in ('pending','processing') then raise exception 'payment intent is not payable'; end if;
  select * into cfg from public.platform_config where id=true;
  if p.purpose='ad_deposit' then
    fee := round(p.amount_minor*cfg.marketing_fee_rate);
    net := p.amount_minor-fee;
    insert into public.deposits(business_id,user_id,tx_ref,provider_ref,currency,gross_minor,fee_rate,fee_minor,net_minor,status,verified_at)
      values(p.business_id,p.user_id,p.reference,p_provider_reference,p.currency,p.amount_minor,cfg.marketing_fee_rate,fee,net,'succeeded',now())
      on conflict(tx_ref) do nothing returning id into deposit_id;
    if deposit_id is not null then
      insert into public.ledger_entries(business_id,entry_type,amount_minor,currency,fee_rate,deposit_id,idempotency_key,note)
      values
        (p.business_id,'deposit_gross',p.amount_minor,p.currency,cfg.marketing_fee_rate,deposit_id,'deposit:'||p.id::text,'Verified gross advertising deposit'),
        (p.business_id,'marketing_fee',fee,p.currency,cfg.marketing_fee_rate,deposit_id,'fee:'||p.id::text,'Marketing fee deducted from gross deposit'),
        (p.business_id,'net_allocation',net,p.currency,cfg.marketing_fee_rate,deposit_id,'allocation:'||p.id::text,'Net advertising allocation');
    end if;
  elsif p.purpose='ai_topup' then
    credits := coalesce(p.credit_amount,0);
    if credits <= 0 then raise exception 'top-up credit amount missing'; end if;
    insert into public.ai_credit_accounts(user_id,purchased_credits) values(p.user_id,credits)
      on conflict(user_id) do update set purchased_credits=public.ai_credit_accounts.purchased_credits+excluded.purchased_credits,updated_at=now();
    insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
      values(p.user_id,'purchased','topup',credits,'topup:'||p.id::text,'Verified AI credit top-up')
      on conflict(idempotency_key) do nothing;
  elsif p.purpose='subscription' then
    if p.subscription_plan_id is null then raise exception 'subscription plan missing'; end if;
    update public.subscriptions set plan_id=p.subscription_plan_id,status='active',current_period_start=now(),
      current_period_end=now()+(select case when billing_period='yearly' then interval '1 year' else interval '1 month' end from public.subscription_plans where id=p.subscription_plan_id),
      updated_at=now() where user_id=p.user_id and status='active';
    if not found then
      insert into public.subscriptions(user_id,plan_id,status,current_period_start,current_period_end)
        select p.user_id,sp.id,'active',now(),now()+case when sp.billing_period='yearly' then interval '1 year' else interval '1 month' end
        from public.subscription_plans sp where sp.id=p.subscription_plan_id;
    end if;
    select sp.included_credits into included_credits from public.subscription_plans sp where sp.id=p.subscription_plan_id;
    select subscription_credits into old_subscription_credits from public.ai_credit_accounts where user_id=p.user_id;
    insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
      values(p.user_id,'subscription','subscription_grant',included_credits,'subscription-start:'||p.id::text,'Verified initial subscription payment')
      on conflict(idempotency_key) do nothing;
    if not cfg.subscription_credit_rollover_enabled and coalesce(old_subscription_credits,0)>0 then
      insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
        values(p.user_id,'subscription','expiry',-old_subscription_credits,'subscription-start-expiry:'||p.id::text,'Unused included subscription credits expired at the start of a new billing period')
        on conflict(idempotency_key) do nothing;
    end if;
    insert into public.ai_credit_accounts(user_id,subscription_credits)
      values(p.user_id,included_credits)
      on conflict(user_id) do update set subscription_credits=
        case when cfg.subscription_credit_rollover_enabled
          then public.ai_credit_accounts.subscription_credits+excluded.subscription_credits
          else excluded.subscription_credits end,updated_at=now();
  end if;
  update public.payment_intents set status='succeeded',provider_status='succeeded',provider_charge_id=p_provider_reference,
    fee_rate=case when p.purpose='ad_deposit' then cfg.marketing_fee_rate else null end,
    fee_minor=case when p.purpose='ad_deposit' then fee else null end,
    net_minor=case when p.purpose='ad_deposit' then net else null end,
    provider_payload=p_provider_payload,verified_at=now(),updated_at=now()
    where id=p.id;
  return jsonb_build_object('ok',true,'already_processed',false,'fee_minor',fee,'net_minor',net,'deposit_id',deposit_id);
end $$;
revoke all on function public.kaliza_complete_payment(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.kaliza_complete_payment(uuid,text,jsonb) to service_role;

-- Freeze marketing and the requested amount immediately when a withdrawal is submitted.
create or replace function public.kaliza_request_withdrawal(
  p_user_id uuid,p_business_id uuid,p_request_id uuid,p_amount_minor bigint
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_owner_id uuid; cur text; available bigint; request_id uuid; existing_request uuid;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  v_owner_id:=p_user_id;
  if v_owner_id is null then raise exception 'user is required'; end if;
  if p_request_id is null then raise exception 'withdrawal request id required'; end if;
  if p_amount_minor<=0 then raise exception 'invalid withdrawal amount'; end if;
  perform 1 from public.businesses where id=p_business_id and owner_id=v_owner_id for update;
  if not found then raise exception 'business access denied'; end if;
  select id into existing_request from public.withdrawal_requests where request_id=p_request_id and user_id=v_owner_id;
  if found then return existing_request; end if;
  select currency into cur from public.platform_config where id=true;
  select coalesce(sum(case
    when entry_type in ('net_allocation','adjustment','reservation_release') then amount_minor
    when entry_type in ('reservation','ad_spend','withdrawal_freeze','withdrawal_paid') then -amount_minor
    else 0 end),0)
    into available from public.ledger_entries where business_id=p_business_id;
  if p_amount_minor>available then raise exception 'withdrawal exceeds available allocation'; end if;
  insert into public.withdrawal_requests(business_id,user_id,request_id,requested_minor,currency,status)
    values(p_business_id,v_owner_id,p_request_id,p_amount_minor,cur,'reconciling') returning id into request_id;
  insert into public.ledger_entries(business_id,entry_type,amount_minor,currency,idempotency_key,note)
    values(p_business_id,'withdrawal_freeze',p_amount_minor,cur,'withdrawal-freeze:'||request_id::text,'Funds frozen for withdrawal reconciliation');
  update public.businesses set marketing_status='withdrawal_pending',updated_at=now() where id=p_business_id;
  update public.campaigns set status='paused',pause_reason='withdrawal_request',updated_at=now()
    where business_id=p_business_id and status='active' and manually_paused=false;
  return request_id;
end $$;
revoke all on function public.kaliza_request_withdrawal(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.kaliza_request_withdrawal(uuid,uuid,uuid,bigint) to service_role;
revoke all on function public.kaliza_reserve_campaign_budget(uuid,uuid,uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.kaliza_reserve_campaign_budget(uuid,uuid,uuid,text,text,bigint) to service_role;

-- Admin-only withdrawal state transition. Payout itself remains manual and must be confirmed externally.
create or replace function public.kaliza_admin_withdrawal_action(
  p_withdrawal_id uuid,p_action text,p_admin_note text default null,p_payout_reference text default null
) returns boolean language plpgsql security definer set search_path=public as $$
declare w public.withdrawal_requests%rowtype; role_name text;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  select * into w from public.withdrawal_requests where id=p_withdrawal_id for update;
  if not found then raise exception 'withdrawal not found'; end if;
  if p_action='resolve' and w.status='reconciling' then
    update public.withdrawal_requests set status='requested',admin_note=p_admin_note where id=w.id;
  elsif p_action='approve' and w.status='requested' then
    update public.withdrawal_requests set status='approved',approved_minor=requested_minor,admin_note=p_admin_note where id=w.id;
  elsif p_action='processing' and w.status='approved' then
    update public.withdrawal_requests set status='processing',admin_note=p_admin_note where id=w.id;
  elsif p_action='reject' and w.status in ('requested','reconciling','approved') then
    insert into public.ledger_entries(business_id,entry_type,amount_minor,currency,idempotency_key,note)
      values(w.business_id,'withdrawal_freeze',-w.requested_minor,w.currency,'withdrawal-release:'||w.id::text,'Withdrawal rejected; frozen amount released');
    update public.withdrawal_requests set status='rejected',admin_note=p_admin_note,processed_at=now() where id=w.id;
    update public.businesses set marketing_status='paused',updated_at=now() where id=w.business_id;
  elsif p_action='paid' and w.status in ('approved','processing') then
    insert into public.ledger_entries(business_id,entry_type,amount_minor,currency,idempotency_key,note)
      values
        (w.business_id,'withdrawal_freeze',-w.requested_minor,w.currency,'withdrawal-release:'||w.id::text,'Withdrawal freeze cleared on confirmed payout'),
        (w.business_id,'withdrawal_paid',coalesce(w.approved_minor,w.requested_minor),w.currency,'withdrawal-paid:'||w.id::text,'Manually processed payout confirmed by administrator');
    update public.withdrawal_requests set status='paid',payout_reference=p_payout_reference,admin_note=p_admin_note,processed_at=now() where id=w.id;
    update public.businesses set marketing_status='paused',updated_at=now() where id=w.business_id;
  else
    raise exception 'invalid withdrawal transition';
  end if;
  return true;
end $$;
revoke all on function public.kaliza_admin_withdrawal_action(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.kaliza_admin_withdrawal_action(uuid,text,text,text) to service_role;



create or replace function public.kaliza_apply_subscription_renewal(p_subscription_id uuid,p_provider_transaction_id text)
returns boolean language plpgsql security definer set search_path=public as $$
declare s public.subscriptions%rowtype; p public.subscription_plans%rowtype; inserted_id uuid; cfg public.platform_config%rowtype; old_credits integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  if coalesce(p_provider_transaction_id,'')='' then raise exception 'provider transaction reference required'; end if;
  select * into s from public.subscriptions where id=p_subscription_id for update;
  if not found then raise exception 'subscription not found'; end if;
  select * into p from public.subscription_plans where id=s.plan_id;
  if not found then raise exception 'subscription plan not found'; end if;
  select * into cfg from public.platform_config where id=true;
  select subscription_credits into old_credits from public.ai_credit_accounts where user_id=s.user_id;
  insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
    values(s.user_id,'subscription','subscription_grant',p.included_credits,
      'subscription-renewal:'||p_provider_transaction_id,'Verified recurring subscription payment')
    on conflict(idempotency_key) do nothing returning id into inserted_id;
  if inserted_id is null then return false; end if;
  if not cfg.subscription_credit_rollover_enabled and coalesce(old_credits,0)>0 then
    insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
      values(s.user_id,'subscription','expiry',-old_credits,'subscription-expiry:'||p_provider_transaction_id,'Unused included subscription credits expired at renewal')
      on conflict(idempotency_key) do nothing;
  end if;
  insert into public.ai_credit_accounts(user_id,subscription_credits) values(s.user_id,p.included_credits)
    on conflict(user_id) do update set subscription_credits=
      case when cfg.subscription_credit_rollover_enabled
        then public.ai_credit_accounts.subscription_credits+excluded.subscription_credits
        else excluded.subscription_credits end,updated_at=now();
  update public.subscriptions set status='active',current_period_start=now(),
    current_period_end=now()+case when p.billing_period='yearly' then interval '1 year' else interval '1 month' end,
    updated_at=now() where id=s.id;
  return true;
end $$;
revoke all on function public.kaliza_apply_subscription_renewal(uuid,text) from public,anon,authenticated;
grant execute on function public.kaliza_apply_subscription_renewal(uuid,text) to service_role;

create or replace function public.kaliza_set_subscription_status(p_subscription_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path=public as $$
declare s public.subscriptions%rowtype; balance integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  if p_status not in ('past_due','cancelled','expired') then raise exception 'invalid subscription status'; end if;
  select * into s from public.subscriptions where id=p_subscription_id for update;
  if not found then return false; end if;
  update public.subscriptions set status=p_status,updated_at=now() where id=s.id;
  if p_status in ('cancelled','expired') then
    update public.ai_credit_accounts set subscription_credits=0,updated_at=now() where user_id=s.user_id;
  end if;
  return true;
end $$;
revoke all on function public.kaliza_set_subscription_status(uuid,text) from public,anon,authenticated;
grant execute on function public.kaliza_set_subscription_status(uuid,text) to service_role;



create or replace function public.kaliza_reconcile_meta_spend(p_campaign_id uuid,p_spend_date date,p_spend_minor bigint)
returns bigint language plpgsql security definer set search_path=public as $$
declare c public.campaigns%rowtype; previous_spend bigint; delta bigint; release_minor bigint; reserve_minor bigint; total_spend bigint;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  if p_spend_minor < 0 then raise exception 'invalid provider spend'; end if;
  select * into c from public.campaigns where id=p_campaign_id for update;
  if not found then raise exception 'campaign not found'; end if;
  select provider_spend_minor into previous_spend from public.meta_spend_reconciliations
    where campaign_id=c.id and spend_date=p_spend_date for update;
  if not found then previous_spend:=0; end if;
  delta:=p_spend_minor-previous_spend;
  if delta=0 then return 0; end if;
  insert into public.meta_spend_reconciliations(campaign_id,business_id,spend_date,provider_spend_minor,updated_at)
    values(c.id,c.business_id,p_spend_date,p_spend_minor,now())
    on conflict(campaign_id,spend_date) do update set provider_spend_minor=excluded.provider_spend_minor,updated_at=now();
  if delta>0 then
    release_minor:=least(delta,c.reserved_minor);
    if release_minor>0 then
      update public.campaigns set reserved_minor=reserved_minor-release_minor,updated_at=now() where id=c.id;
      insert into public.ledger_entries(business_id,campaign_id,entry_type,amount_minor,currency,idempotency_key,note)
        values(c.business_id,c.id,'reservation_release',release_minor,c.currency,
          'meta-reserve-release:'||c.id::text||':'||p_spend_date::text||':'||p_spend_minor::text,'Meta spend converted reserved budget into actual spend')
        on conflict(idempotency_key) do nothing;
    end if;
  else
    select coalesce(sum(provider_spend_minor),0) into total_spend from public.meta_spend_reconciliations where campaign_id=c.id;
    reserve_minor:=least(-delta,greatest(0,c.budget_minor-total_spend-c.reserved_minor));
    if reserve_minor>0 then
      update public.campaigns set reserved_minor=reserved_minor+reserve_minor,updated_at=now() where id=c.id;
      insert into public.ledger_entries(business_id,campaign_id,entry_type,amount_minor,currency,idempotency_key,note)
        values(c.business_id,c.id,'reservation',reserve_minor,c.currency,
          'meta-reserve-correction:'||c.id::text||':'||p_spend_date::text||':'||p_spend_minor::text,'Meta spend correction restored reserved budget')
        on conflict(idempotency_key) do nothing;
    end if;
  end if;
  insert into public.ledger_entries(business_id,campaign_id,entry_type,amount_minor,currency,idempotency_key,note)
    values(c.business_id,c.id,'ad_spend',delta,c.currency,
      'meta-spend:'||c.id::text||':'||p_spend_date::text||':'||p_spend_minor::text,'Reconciled Meta provider spend')
    on conflict(idempotency_key) do nothing;
  return delta;
end $$;
revoke all on function public.kaliza_reconcile_meta_spend(uuid,date,bigint) from public,anon,authenticated;
grant execute on function public.kaliza_reconcile_meta_spend(uuid,date,bigint) to service_role;

create or replace function public.kaliza_release_campaign_reservation(p_campaign_id uuid,p_reason text default 'Campaign budget released')
returns bigint language plpgsql security definer set search_path=public as $$
declare c public.campaigns%rowtype; release_minor bigint;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  select * into c from public.campaigns where id=p_campaign_id for update;
  if not found then raise exception 'campaign not found'; end if;
  release_minor:=c.reserved_minor;
  if release_minor<=0 then return 0; end if;
  update public.campaigns set reserved_minor=0,updated_at=now() where id=c.id;
  insert into public.ledger_entries(business_id,campaign_id,entry_type,amount_minor,currency,idempotency_key,note)
    values(c.business_id,c.id,'reservation_release',release_minor,c.currency,
      'campaign-release:'||c.id::text,p_reason)
    on conflict(idempotency_key) do nothing;
  return release_minor;
end $$;
revoke all on function public.kaliza_release_campaign_reservation(uuid,text) from public,anon,authenticated;
grant execute on function public.kaliza_release_campaign_reservation(uuid,text) to service_role;



-- Administrator read access for the operational queues and cross-business overview.
drop policy if exists "admins read businesses" on public.businesses;
create policy "admins read businesses" on public.businesses for select to authenticated
  using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read payment intents" on public.payment_intents;
create policy "admins read payment intents" on public.payment_intents for select to authenticated
  using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read withdrawal requests" on public.withdrawal_requests;
create policy "admins read withdrawal requests" on public.withdrawal_requests for select to authenticated
  using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read subscriptions" on public.subscriptions;
create policy "admins read subscriptions" on public.subscriptions for select to authenticated
  using (public.has_role(auth.uid(),'admin'));



-- Agent execution history and per-tool audit trail, strictly scoped to one business.
create table if not exists public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.business_conversations(id) on delete cascade,
  request_id uuid not null,
  status text not null default 'processing' check (status in ('processing','completed','failed','needs_attention')),
  input_text text not null,
  result_text text,
  reserved_credits integer not null default 0,
  actual_credits integer not null default 0,
  provider_model text,
  provider_request_id text,
  provider_cost_usd numeric(18,10),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  tool_calls jsonb not null default '[]'::jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(business_id,user_id,request_id)
);
create index if not exists agent_tasks_business_created_idx on public.agent_tasks(business_id,created_at desc);
alter table public.agent_tasks enable row level security;
grant select on public.agent_tasks to authenticated;
grant all on public.agent_tasks to service_role;
create policy "owners read business agent tasks" on public.agent_tasks for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

alter table public.business_messages add column if not exists task_id uuid references public.agent_tasks(id) on delete set null;
create index if not exists business_messages_task_idx on public.business_messages(task_id) where task_id is not null;

create table if not exists public.agent_task_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.agent_tasks(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  tool_name text not null,
  status text not null check (status in ('running','succeeded','failed')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  idempotency_key text not null unique,
  error_message text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists agent_task_events_task_idx on public.agent_task_events(task_id,started_at);
alter table public.agent_task_events enable row level security;
grant select on public.agent_task_events to authenticated;
grant all on public.agent_task_events to service_role;
create policy "owners read business agent tool events" on public.agent_task_events for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));



-- OpenRouter image/video generation assets and asynchronous video jobs.
alter table public.platform_config
  add column if not exists image_generation_max_reservation_credits integer not null default 50 check (image_generation_max_reservation_credits > 0),
  add column if not exists video_generation_max_reservation_credits integer not null default 100 check (video_generation_max_reservation_credits > 0),
  add column if not exists video_default_model text,
  add column if not exists video_default_duration_seconds integer not null default 5 check (video_default_duration_seconds between 1 and 300),
  add column if not exists video_default_resolution text not null default '720p',
  add column if not exists video_default_aspect_ratio text not null default '9:16',
  add column if not exists video_generate_audio boolean not null default false;

create table if not exists public.business_creatives (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  agent_task_id uuid references public.agent_tasks(id) on delete set null,
  video_job_id uuid,
  media_type text not null check (media_type in ('image','video')),
  status text not null default 'ready' check (status in ('ready','needs_attention','failed')),
  prompt text not null,
  provider_model text not null,
  provider_request_id text,
  storage_path text not null unique,
  public_url text not null,
  content_type text not null,
  file_size_bytes bigint,
  created_at timestamptz not null default now()
);
create index if not exists business_creatives_business_created_idx on public.business_creatives(business_id,created_at desc);
alter table public.business_creatives enable row level security;
grant select on public.business_creatives to authenticated;
grant all on public.business_creatives to service_role;
create policy "owners read business creatives" on public.business_creatives for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

create table if not exists public.video_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  agent_task_id uuid references public.agent_tasks(id) on delete set null,
  reservation_id uuid references public.ai_credit_reservations(id) on delete set null,
  source_creative_id uuid references public.business_creatives(id) on delete set null,
  idempotency_key text not null unique,
  provider_job_id text unique,
  polling_url text,
  provider_model text not null,
  prompt text not null,
  duration_seconds integer not null,
  resolution text not null,
  aspect_ratio text not null,
  generate_audio boolean not null default false,
  status text not null default 'submitting' check (status in ('submitting','pending','processing','completed','failed','needs_attention')),
  provider_cost_usd numeric(18,10),
  actual_credits integer not null default 0,
  storage_path text,
  public_url text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists video_generation_jobs_status_idx on public.video_generation_jobs(status,created_at);
create index if not exists video_generation_jobs_business_idx on public.video_generation_jobs(business_id,created_at desc);
alter table public.video_generation_jobs enable row level security;
grant select on public.video_generation_jobs to authenticated;
grant all on public.video_generation_jobs to service_role;
create policy "owners read business video jobs" on public.video_generation_jobs for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));



insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('business-creatives','business-creatives',true,52428800,array['image/png','image/jpeg','image/webp','video/mp4'])
on conflict(id) do update set public=true,file_size_limit=52428800,allowed_mime_types=array['image/png','image/jpeg','image/webp','video/mp4'];
drop policy if exists "public read business creatives" on storage.objects;
create policy "public read business creatives" on storage.objects for select to anon,authenticated
  using (bucket_id='business-creatives');



create table if not exists public.image_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  agent_task_id uuid references public.agent_tasks(id) on delete set null,
  reservation_id uuid references public.ai_credit_reservations(id) on delete set null,
  idempotency_key text not null unique,
  provider_request_id text,
  status text not null default 'submitting' check (status in ('submitting','completed','failed','needs_attention')),
  prompt text not null,
  aspect_ratio text not null,
  quality text not null,
  provider_model text not null default 'openrouter/auto',
  provider_cost_usd numeric(18,10),
  actual_credits integer not null default 0,
  storage_path text,
  public_url text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists image_generation_jobs_business_idx on public.image_generation_jobs(business_id,created_at desc);
alter table public.image_generation_jobs enable row level security;
grant select on public.image_generation_jobs to authenticated;
grant all on public.image_generation_jobs to service_role;
create policy "owners read business image jobs" on public.image_generation_jobs for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
alter table public.business_creatives add column if not exists image_job_id uuid references public.image_generation_jobs(id) on delete set null;
alter table public.business_creatives add constraint business_creatives_video_job_fk
  foreign key(video_job_id) references public.video_generation_jobs(id) on delete set null;
create unique index if not exists business_creatives_image_job_idx on public.business_creatives(image_job_id) where image_job_id is not null;



create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx on public.admin_audit_log(created_at desc);
alter table public.admin_audit_log enable row level security;
grant select on public.admin_audit_log to authenticated;
grant all on public.admin_audit_log to service_role;
create policy "admins read audit log" on public.admin_audit_log for select to authenticated
  using (public.has_role(auth.uid(),'admin'));



drop policy if exists "admins read agent tasks" on public.agent_tasks;
create policy "admins read agent tasks" on public.agent_tasks for select to authenticated using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read agent task events" on public.agent_task_events;
create policy "admins read agent task events" on public.agent_task_events for select to authenticated using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read AI usage events" on public.ai_usage_events;
create policy "admins read AI usage events" on public.ai_usage_events for select to authenticated using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read AI credit accounts" on public.ai_credit_accounts;
create policy "admins read AI credit accounts" on public.ai_credit_accounts for select to authenticated using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read business creatives" on public.business_creatives;
create policy "admins read business creatives" on public.business_creatives for select to authenticated using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read video generation jobs" on public.video_generation_jobs;
create policy "admins read video generation jobs" on public.video_generation_jobs for select to authenticated using (public.has_role(auth.uid(),'admin'));
drop policy if exists "admins read image generation jobs" on public.image_generation_jobs;
create policy "admins read image generation jobs" on public.image_generation_jobs for select to authenticated using (public.has_role(auth.uid(),'admin'));



create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  low_balance boolean not null default true,
  campaign_updates boolean not null default true,
  payment_updates boolean not null default true,
  in_app_enabled boolean not null default true,
  sms_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
grant select,insert,update on public.notification_preferences to authenticated;
grant all on public.notification_preferences to service_role;
create policy "users read own notification preferences" on public.notification_preferences for select to authenticated using (user_id=auth.uid());
create policy "users insert own notification preferences" on public.notification_preferences for insert to authenticated with check (user_id=auth.uid());
create policy "users update own notification preferences" on public.notification_preferences for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());



create table if not exists public.phone_verification_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_e164 text not null,
  code_hash text not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists phone_verification_user_created_idx on public.phone_verification_challenges(user_id,created_at desc);
alter table public.phone_verification_challenges enable row level security;
grant all on public.phone_verification_challenges to service_role;



-- Semantic business memory uses the same OpenRouter account and a globally configurable embedding model.
create extension if not exists vector with schema extensions;
alter table public.platform_config
  add column if not exists ai_embedding_model text not null default 'openai/text-embedding-3-small',
  add column if not exists ai_embedding_cost_per_million_usd numeric(18,10) not null default 0.02 check (ai_embedding_cost_per_million_usd > 0);
alter table public.business_knowledge
  add column if not exists embedding extensions.vector,
  add column if not exists embedding_model text;
alter table public.business_artifacts
  add column if not exists embedding extensions.vector,
  add column if not exists embedding_model text,
  add column if not exists processing_task_id uuid,
  add column if not exists reservation_id uuid references public.ai_credit_reservations(id) on delete set null,
  add column if not exists provider_model text,
  add column if not exists provider_cost_usd numeric(18,10),
  add column if not exists credits_charged integer not null default 0,
  add column if not exists last_error text;

create or replace function public.kaliza_search_business_knowledge(
  p_business_id uuid,p_embedding extensions.vector,p_embedding_model text,p_limit integer default 12
) returns table(
  id uuid,category text,knowledge_key text,value jsonb,confidence numeric,fact_status text,
  source_type text,source_id text,version integer,similarity double precision
) language sql stable security definer set search_path=public,extensions as $$
  select k.id,k.category,k.knowledge_key,k.value,k.confidence,k.fact_status,k.source_type,k.source_id,k.version,
    1-(k.embedding <=> p_embedding) as similarity
  from public.business_knowledge k
  where k.business_id=p_business_id and k.embedding is not null and k.embedding_model=p_embedding_model
    and k.fact_status in ('confirmed','assumption','needs_confirmation')
  order by k.embedding <=> p_embedding
  limit greatest(1,least(coalesce(p_limit,12),50))
$$;
revoke all on function public.kaliza_search_business_knowledge(uuid,extensions.vector,text,integer) from public,anon,authenticated;
grant execute on function public.kaliza_search_business_knowledge(uuid,extensions.vector,text,integer) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('business-artifacts','business-artifacts',false,20971520,
  array['text/plain','text/markdown','text/csv','application/json','application/pdf','image/png','image/jpeg','image/webp'])
on conflict(id) do update set public=false,file_size_limit=20971520,
  allowed_mime_types=array['text/plain','text/markdown','text/csv','application/json','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword','image/png','image/jpeg','image/webp'];
drop policy if exists "owners upload business artifacts" on storage.objects;
create policy "owners upload business artifacts" on storage.objects for insert to authenticated
  with check (bucket_id='business-artifacts' and (storage.foldername(name))[1] in
    (select b.id::text from public.businesses b where b.owner_id=auth.uid()));
drop policy if exists "owners read business artifacts storage" on storage.objects;
create policy "owners read business artifacts storage" on storage.objects for select to authenticated
  using (bucket_id='business-artifacts' and (storage.foldername(name))[1] in
    (select b.id::text from public.businesses b where b.owner_id=auth.uid()));
drop policy if exists "owners delete business artifacts storage" on storage.objects;
create policy "owners delete business artifacts storage" on storage.objects for delete to authenticated
  using (bucket_id='business-artifacts' and (storage.foldername(name))[1] in
    (select b.id::text from public.businesses b where b.owner_id=auth.uid()));



alter table public.platform_config
  add column if not exists ai_artifact_max_reservation_credits integer not null default 50 check (ai_artifact_max_reservation_credits > 0),
  add column if not exists subscription_credit_rollover_enabled boolean not null default false;
alter table public.business_artifacts drop constraint if exists business_artifacts_processing_status_check;
alter table public.business_artifacts add constraint business_artifacts_processing_status_check
  check (processing_status in ('pending','processing','ready','failed','needs_attention'));



alter table public.platform_config
  add column if not exists campaign_optimizer_default_lookback_days integer not null default 7 check (campaign_optimizer_default_lookback_days between 1 and 30),
  add column if not exists campaign_optimizer_default_min_clicks integer not null default 30 check (campaign_optimizer_default_min_clicks >= 1),
  add column if not exists campaign_optimizer_default_max_frequency numeric(8,3) not null default 4 check (campaign_optimizer_default_max_frequency > 1),
  add column if not exists campaign_optimizer_default_cooldown_hours integer not null default 12 check (campaign_optimizer_default_cooldown_hours between 1 and 168),
  add column if not exists campaign_optimizer_default_min_results integer not null default 1 check (campaign_optimizer_default_min_results >= 1);

create table if not exists public.campaign_optimization_policies (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  enabled boolean not null default false,
  auto_pause_no_results boolean not null default false,
  auto_pause_high_frequency boolean not null default false,
  auto_pause_high_cost boolean not null default false,
  auto_pause_daily_spend boolean not null default false,
  lookback_days integer not null default 7 check (lookback_days between 1 and 30),
  min_clicks integer not null default 30 check (min_clicks >= 1),
  min_results integer not null default 1 check (min_results >= 1),
  max_frequency numeric(8,3) not null default 4 check (max_frequency > 1),
  max_cost_per_result_minor bigint check (max_cost_per_result_minor is null or max_cost_per_result_minor > 0),
  max_daily_spend_minor bigint check (max_daily_spend_minor is null or max_daily_spend_minor > 0),
  cooldown_hours integer not null default 12 check (cooldown_hours between 1 and 168),
  last_action_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.campaign_optimization_policies enable row level security;
grant select,insert,update on public.campaign_optimization_policies to authenticated;
grant all on public.campaign_optimization_policies to service_role;
create policy "owners read campaign optimization policies" on public.campaign_optimization_policies for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
create policy "owners insert campaign optimization policies" on public.campaign_optimization_policies for insert to authenticated
  with check (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
create policy "owners update campaign optimization policies" on public.campaign_optimization_policies for update to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()))
  with check (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

create table if not exists public.campaign_optimization_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  action text not null check (action in ('pause','budget_adjustment','recommendation')),
  reason text not null,
  metrics jsonb not null default '{}'::jsonb,
  status text not null check (status in ('succeeded','failed','skipped')),
  created_at timestamptz not null default now()
);
create index if not exists campaign_optimization_events_business_created_idx on public.campaign_optimization_events(business_id,created_at desc);
alter table public.campaign_optimization_events enable row level security;
grant select on public.campaign_optimization_events to authenticated;
grant all on public.campaign_optimization_events to service_role;
create policy "owners read campaign optimization events" on public.campaign_optimization_events for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
create policy "admins read campaign optimization events" on public.campaign_optimization_events for select to authenticated
  using (public.has_role(auth.uid(),'admin'));



create or replace function public.kaliza_reserve_campaign_resume(
  p_user_id uuid,p_business_id uuid,p_campaign_id uuid,p_request_id uuid,p_budget_minor bigint
) returns boolean language plpgsql security definer set search_path=public as $$
declare v_owner_id uuid; cur text; available bigint; minimum_balance bigint; existing_key text;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  if p_request_id is null or p_budget_minor<=0 then raise exception 'invalid resume request'; end if;
  select b.owner_id into v_owner_id from public.businesses b where b.id=p_business_id for update;
  if v_owner_id is null or v_owner_id<>p_user_id then raise exception 'business access denied'; end if;
  perform 1 from public.campaigns where id=p_campaign_id and business_id=p_business_id and status='paused' for update;
  if not found then raise exception 'campaign is not paused'; end if;
  if exists(select 1 from public.businesses where id=p_business_id and marketing_status<>'active') then raise exception 'business marketing is not active'; end if;
  existing_key:='campaign-resume:'||p_campaign_id::text||':'||p_request_id::text;
  if exists(select 1 from public.ledger_entries where idempotency_key=existing_key) then return true; end if;
  select currency,min_active_balance_minor into cur,minimum_balance from public.platform_config where id=true;
  select coalesce(sum(case
    when entry_type in ('net_allocation','adjustment','reservation_release') then amount_minor
    when entry_type in ('reservation','ad_spend','withdrawal_freeze','withdrawal_paid') then -amount_minor
    else 0 end),0)
    into available from public.ledger_entries where business_id=p_business_id;
  if available-p_budget_minor<minimum_balance then raise exception 'insufficient available advertising balance'; end if;
  insert into public.ledger_entries(business_id,campaign_id,entry_type,amount_minor,currency,idempotency_key,note)
    values(p_business_id,p_campaign_id,'reservation',p_budget_minor,cur,existing_key,'Campaign budget re-reserved after owner-approved resume');
  update public.campaigns set reserved_minor=reserved_minor+p_budget_minor,updated_at=now() where id=p_campaign_id;
  return true;
end $$;
revoke all on function public.kaliza_reserve_campaign_resume(uuid,uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.kaliza_reserve_campaign_resume(uuid,uuid,uuid,uuid,bigint) to service_role;



create table if not exists public.business_knowledge_review_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  knowledge_id uuid not null references public.business_knowledge(id) on delete cascade,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  previous_status text,
  new_status text not null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists business_knowledge_review_events_business_idx on public.business_knowledge_review_events(business_id,created_at desc);
alter table public.business_knowledge_review_events enable row level security;
grant select on public.business_knowledge_review_events to authenticated;
grant all on public.business_knowledge_review_events to service_role;
create policy "owners read business knowledge review events" on public.business_knowledge_review_events for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));
create policy "admins read business knowledge review events" on public.business_knowledge_review_events for select to authenticated
  using (public.has_role(auth.uid(),'admin'));



create or replace function public.kaliza_review_business_knowledge(
  p_business_id uuid,p_knowledge_id uuid,p_actor_user_id uuid,p_new_status text,p_note text default null
) returns boolean language plpgsql security definer set search_path=public as $$
declare old_status text; owner_id uuid;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then raise exception 'service role required'; end if;
  if p_new_status not in ('confirmed','assumption','needs_confirmation','conflicted','stale') then raise exception 'invalid knowledge status'; end if;
  select b.owner_id into owner_id from public.businesses b where b.id=p_business_id;
  if owner_id is null or owner_id<>p_actor_user_id then raise exception 'business access denied'; end if;
  select fact_status into old_status from public.business_knowledge where id=p_knowledge_id and business_id=p_business_id for update;
  if not found then raise exception 'business knowledge not found'; end if;
  update public.business_knowledge set fact_status=p_new_status,updated_at=now() where id=p_knowledge_id and business_id=p_business_id;
  insert into public.business_knowledge_review_events(business_id,knowledge_id,actor_user_id,previous_status,new_status,note)
    values(p_business_id,p_knowledge_id,p_actor_user_id,old_status,p_new_status,p_note);
  return true;
end $$;
revoke all on function public.kaliza_review_business_knowledge(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.kaliza_review_business_knowledge(uuid,uuid,uuid,text,text) to service_role;



alter table public.platform_config
  add column if not exists ai_memory_recent_facts_limit integer not null default 30 check (ai_memory_recent_facts_limit between 1 and 100),
  add column if not exists ai_memory_semantic_matches integer not null default 12 check (ai_memory_semantic_matches between 1 and 50),
  add column if not exists ai_memory_backfill_per_task integer not null default 3 check (ai_memory_backfill_per_task between 0 and 10),
  add column if not exists agent_max_tool_calls_per_task integer not null default 6 check (agent_max_tool_calls_per_task between 1 and 12),
  add column if not exists agent_max_conversation_messages integer not null default 20 check (agent_max_conversation_messages between 5 and 100),
  add column if not exists business_artifact_max_size_bytes bigint not null default 20971520 check (business_artifact_max_size_bytes between 1048576 and 20971520),
  add column if not exists business_memory_retention_days integer not null default 0 check (business_memory_retention_days between 0 and 3650);



alter table public.agent_tasks drop constraint if exists agent_tasks_status_check;
alter table public.agent_tasks add constraint agent_tasks_status_check
  check (status in ('queued','processing','completed','failed','needs_attention'));
alter table public.agent_tasks alter column status set default 'queued';
alter table public.agent_tasks
  add column if not exists input_message_id uuid references public.business_messages(id) on delete set null,
  add column if not exists reservation_id uuid references public.ai_credit_reservations(id) on delete set null,
  add column if not exists claimed_at timestamptz;

