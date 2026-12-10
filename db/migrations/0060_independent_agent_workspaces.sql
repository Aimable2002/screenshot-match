-- Generalize the durable agent workspace so a user can work before creating a business.
-- Existing business-scoped rows and policies remain valid; null business_id denotes a
-- user-owned independent workspace conversation/task.
alter table public.business_conversations alter column business_id drop not null;
alter table public.business_messages alter column business_id drop not null;
alter table public.agent_tasks alter column business_id drop not null;
alter table public.ai_credit_reservations alter column business_id drop not null;
alter table public.ai_usage_events alter column business_id drop not null;

create index if not exists business_conversations_user_updated_idx
  on public.business_conversations(user_id, updated_at desc)
  where business_id is null;
create index if not exists agent_tasks_user_workspace_idx
  on public.agent_tasks(user_id, created_at desc)
  where business_id is null;
create unique index if not exists agent_tasks_user_workspace_request_idx
  on public.agent_tasks(user_id, request_id)
  where business_id is null;

-- Users may read only their own independent conversations, messages and tasks.
drop policy if exists "users read own workspace conversations" on public.business_conversations;
drop policy if exists "business owners read their conversations" on public.business_conversations;
create policy "business owners read their conversations"
  on public.business_conversations for select to authenticated
  using (
    (business_id is null and user_id = (select auth.uid()))
    or exists (select 1 from public.businesses b where b.id = business_conversations.business_id and b.owner_id = (select auth.uid()))
  );
drop policy if exists "users read own workspace messages" on public.business_messages;
drop policy if exists "business owners read their messages" on public.business_messages;
create policy "business owners read their messages"
  on public.business_messages for select to authenticated
  using (
    (business_id is null and user_id = (select auth.uid()))
    or exists (select 1 from public.businesses b where b.id = business_messages.business_id and b.owner_id = (select auth.uid()))
  );
drop policy if exists "users read own workspace tasks" on public.agent_tasks;
drop policy if exists "authenticated_read_all" on public.agent_tasks;
create policy "authenticated_read_all"
  on public.agent_tasks for select to authenticated
  using (
    has_role((select auth.uid()), 'admin'::app_role)
    or exists (select 1 from public.businesses b where b.id = agent_tasks.business_id and b.owner_id = (select auth.uid()))
    or (business_id is null and user_id = (select auth.uid()))
  );

-- Rate limiting for independent user workspaces is distinct from per-business limits.
alter table public.platform_config
  add column if not exists agent_max_requests_per_user_per_hour integer not null default 30
    check (agent_max_requests_per_user_per_hour between 1 and 1000),
  add column if not exists agent_max_concurrent_tasks_per_user integer not null default 3
    check (agent_max_concurrent_tasks_per_user between 1 and 50);

create table if not exists public.user_rate_limit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  bucket_key text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(user_id, request_id, bucket_key)
);
create index if not exists user_rate_limit_events_window_idx
  on public.user_rate_limit_events(user_id, bucket_key, created_at desc);
alter table public.user_rate_limit_events enable row level security;
revoke all on public.user_rate_limit_events from public, anon, authenticated;
grant all on public.user_rate_limit_events to service_role;

create or replace function public.kaliza_consume_user_rate_limit(
  p_user_id uuid,
  p_request_id uuid,
  p_bucket_key text,
  p_hourly_limit integer,
  p_concurrent_limit integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  hourly_count integer;
  active_count integer;
  existing_event uuid;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_user_id is null or p_request_id is null or p_hourly_limit < 1 or p_concurrent_limit < 1 then
    raise exception 'invalid user rate limit request';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_bucket_key, 0));

  select id into existing_event
  from public.user_rate_limit_events
  where user_id = p_user_id and request_id = p_request_id and bucket_key = p_bucket_key;
  if existing_event is not null then
    return jsonb_build_object('allowed', true, 'existing', true);
  end if;

  select count(*) into hourly_count
  from public.user_rate_limit_events
  where user_id = p_user_id and bucket_key = p_bucket_key
    and created_at >= now() - interval '1 hour';

  select count(*) into active_count
  from public.user_rate_limit_events
  where user_id = p_user_id and bucket_key = p_bucket_key
    and completed_at is null;

  if active_count >= p_concurrent_limit then
    return jsonb_build_object('allowed', false, 'reason', 'concurrency', 'retry_after_seconds', 60);
  end if;
  if hourly_count >= p_hourly_limit then
    return jsonb_build_object('allowed', false, 'reason', 'hourly_limit', 'retry_after_seconds', 3600);
  end if;

  insert into public.user_rate_limit_events(user_id, request_id, bucket_key)
    values(p_user_id, p_request_id, p_bucket_key);
  return jsonb_build_object('allowed', true, 'existing', false);
end;
$$;
revoke all on function public.kaliza_consume_user_rate_limit(uuid, uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.kaliza_consume_user_rate_limit(uuid, uuid, text, integer, integer)
  to service_role;

-- Reuse the same customer credit buckets, reservation ledger, debt rules and settlement
-- for independent workspace tasks. A null business_id is valid only for user-owned tasks.
create or replace function public.kaliza_reserve_ai_credits(
  p_user_id uuid,
  p_business_id uuid,
  p_task_id text,
  p_amount integer
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.platform_config%rowtype;
  acct public.ai_credit_accounts%rowtype;
  daily_take integer;
  sub_take integer;
  purchased_take integer;
  reserve_amount integer;
  available integer;
  reservation_id uuid;
  reset_day date;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_user_id is null or p_task_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'invalid AI credit reservation';
  end if;
  if p_business_id is not null and not exists (
    select 1 from public.businesses where id = p_business_id and owner_id = p_user_id
  ) then
    raise exception 'business access denied';
  end if;

  -- Null business IDs are not covered by the legacy composite unique index.
  -- Serialize every reservation for this user/task before checking for a retry.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_task_id, 0));

  select id into reservation_id
  from public.ai_credit_reservations
  where user_id = p_user_id and task_id = p_task_id and status = 'reserved'
  for update;
  if reservation_id is not null then return reservation_id; end if;

  select * into cfg from public.platform_config where id = true;
  if not found then raise exception 'platform configuration unavailable'; end if;
  reset_day := (now() at time zone cfg.server_timezone)::date;

  insert into public.ai_credit_accounts(user_id) values(p_user_id)
    on conflict(user_id) do nothing;
  select * into acct from public.ai_credit_accounts where user_id = p_user_id for update;

  if acct.daily_reset_on is distinct from reset_day then
    update public.ai_credit_accounts
      set daily_credits_remaining = cfg.daily_free_ai_credits, daily_reset_on = reset_day
      where user_id = p_user_id returning * into acct;
    insert into public.ai_credit_ledger(user_id,bucket,entry_type,amount,idempotency_key,note)
      values(p_user_id,'daily','daily_grant',cfg.daily_free_ai_credits,
        'daily:' || p_user_id::text || ':' || reset_day::text,'Daily free AI allowance')
      on conflict(idempotency_key) do nothing;
  end if;

  available := acct.daily_credits_remaining + acct.subscription_credits + acct.purchased_credits;
  if coalesce(acct.debt_credits,0) > 0 or available <= 0 then
    raise exception 'insufficient AI credits: new tasks require a positive balance and no outstanding debt';
  end if;
  reserve_amount := least(p_amount, available);
  daily_take := least(acct.daily_credits_remaining, reserve_amount);
  sub_take := least(acct.subscription_credits, reserve_amount - daily_take);
  purchased_take := reserve_amount - daily_take - sub_take;

  update public.ai_credit_accounts
    set daily_credits_remaining = daily_credits_remaining - daily_take,
        subscription_credits = subscription_credits - sub_take,
        purchased_credits = purchased_credits - purchased_take,
        reserved_credits = reserved_credits + reserve_amount,
        updated_at = now()
    where user_id = p_user_id;

  insert into public.ai_credit_reservations(
    user_id,business_id,task_id,reserved_credits,daily_bucket,subscription_bucket,purchased_bucket
  ) values(p_user_id,p_business_id,p_task_id,reserve_amount,daily_take,sub_take,purchased_take)
    returning id into reservation_id;

  insert into public.ai_credit_ledger(
    user_id,business_id,reservation_id,bucket,entry_type,amount,idempotency_key,note
  ) values(p_user_id,p_business_id,reservation_id,'adjustment','reserve',-reserve_amount,
    'reserve:' || reservation_id::text,'AI task credit reservation')
    on conflict(idempotency_key) do nothing;
  return reservation_id;
end;
$$;
revoke all on function public.kaliza_reserve_ai_credits(uuid,uuid,text,integer)
  from public, anon, authenticated;
grant execute on function public.kaliza_reserve_ai_credits(uuid,uuid,text,integer)
  to service_role;
