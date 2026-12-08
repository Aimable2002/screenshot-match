alter table public.platform_config
  add column if not exists agent_max_requests_per_business_per_hour integer not null default 30,
  add column if not exists agent_max_concurrent_tasks_per_business integer not null default 3;

alter table public.platform_config
  drop constraint if exists platform_config_agent_max_requests_per_business_per_hour_check,
  drop constraint if exists platform_config_agent_max_concurrent_tasks_per_business_check;

alter table public.platform_config
  add constraint platform_config_agent_max_requests_per_business_per_hour_check
    check (agent_max_requests_per_business_per_hour between 1 and 1000),
  add constraint platform_config_agent_max_concurrent_tasks_per_business_check
    check (agent_max_concurrent_tasks_per_business between 1 and 50);

create table if not exists public.business_rate_limit_events (
  request_id uuid primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  bucket_key text not null check (bucket_key ~ '^[a-z0-9_]{1,32}$'),
  created_at timestamptz not null default now()
);
create index if not exists business_rate_limit_events_window_idx
  on public.business_rate_limit_events(business_id,bucket_key,created_at desc);
create index if not exists business_rate_limit_events_cleanup_idx
  on public.business_rate_limit_events(created_at);
alter table public.business_rate_limit_events enable row level security;
grant all on public.business_rate_limit_events to service_role;
drop policy if exists "service role manages business rate limits" on public.business_rate_limit_events;
create policy "service role manages business rate limits"
  on public.business_rate_limit_events for all to service_role using (true) with check (true);

create or replace function public.kaliza_consume_business_rate_limit(
  p_business_id uuid,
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
  v_existing_business uuid;
  v_active_count integer;
  v_hourly_count integer;
  v_oldest timestamptz;
  v_retry integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_business_id is null or p_request_id is null
    or p_bucket_key !~ '^[a-z0-9_]{1,32}$'
    or p_hourly_limit < 1 or p_hourly_limit > 1000
    or p_concurrent_limit < 1 or p_concurrent_limit > 50 then
    raise exception 'invalid business rate limit arguments';
  end if;

  select business_id into v_existing_business
  from public.business_rate_limit_events where request_id=p_request_id;
  if found then
    if v_existing_business<>p_business_id then raise exception 'rate limit request belongs to another business'; end if;
    return jsonb_build_object('allowed',true,'replayed',true,'remaining',0,'retry_after_seconds',0);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_business_id::text||':'||p_bucket_key,0));

  -- Recheck after acquiring the workspace lock to make retries race-safe.
  select business_id into v_existing_business
  from public.business_rate_limit_events where request_id=p_request_id;
  if found then
    if v_existing_business<>p_business_id then raise exception 'rate limit request belongs to another business'; end if;
    return jsonb_build_object('allowed',true,'replayed',true,'remaining',0,'retry_after_seconds',0);
  end if;

  delete from public.business_rate_limit_events
  where business_id=p_business_id and bucket_key=p_bucket_key and created_at<now()-interval '24 hours';

  select count(*) into v_active_count
  from public.agent_tasks
  where business_id=p_business_id
    and status not in ('completed','failed','needs_attention')
    and created_at>now()-interval '2 hours';
  if v_active_count>=p_concurrent_limit then
    return jsonb_build_object('allowed',false,'reason','concurrency','remaining',0,'retry_after_seconds',60);
  end if;

  select count(*),min(created_at) into v_hourly_count,v_oldest
  from public.business_rate_limit_events
  where business_id=p_business_id and bucket_key=p_bucket_key
    and created_at>=now()-interval '1 hour';
  if v_hourly_count>=p_hourly_limit then
    v_retry:=greatest(1,ceil(extract(epoch from (v_oldest+interval '1 hour'-now())))::integer);
    return jsonb_build_object('allowed',false,'reason','hourly_limit','remaining',0,'retry_after_seconds',v_retry);
  end if;

  insert into public.business_rate_limit_events(request_id,business_id,bucket_key)
  values(p_request_id,p_business_id,p_bucket_key);

  return jsonb_build_object(
    'allowed',true,'replayed',false,
    'remaining',greatest(0,p_hourly_limit-v_hourly_count-1),
    'retry_after_seconds',0
  );
end;
$$;

revoke all on function public.kaliza_consume_business_rate_limit(uuid,uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.kaliza_consume_business_rate_limit(uuid,uuid,text,integer,integer) to service_role;
