alter table public.business_rate_limit_events
  add column if not exists completed_at timestamptz;
create index if not exists business_rate_limit_events_active_idx
  on public.business_rate_limit_events(business_id,created_at)
  where completed_at is null;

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
  if p_business_id is null or p_request_id is null or p_bucket_key is null
    or p_bucket_key !~ '^[a-z0-9_]{1,32}$'
    or p_hourly_limit is null or p_hourly_limit < 1 or p_hourly_limit > 1000
    or p_concurrent_limit is null or p_concurrent_limit < 1 or p_concurrent_limit > 50 then
    raise exception 'invalid business rate limit arguments';
  end if;

  select business_id into v_existing_business
  from public.business_rate_limit_events where request_id=p_request_id;
  if found then
    if v_existing_business<>p_business_id then raise exception 'rate limit request belongs to another business'; end if;
    return jsonb_build_object('allowed',true,'replayed',true,'remaining',0,'retry_after_seconds',0);
  end if;

  -- One lock per business serializes all buckets and makes concurrent limits atomic.
  perform pg_advisory_xact_lock(hashtextextended(p_business_id::text,0));

  select business_id into v_existing_business
  from public.business_rate_limit_events where request_id=p_request_id;
  if found then
    if v_existing_business<>p_business_id then raise exception 'rate limit request belongs to another business'; end if;
    return jsonb_build_object('allowed',true,'replayed',true,'remaining',0,'retry_after_seconds',0);
  end if;

  delete from public.business_rate_limit_events
  where business_id=p_business_id and created_at<now()-interval '24 hours';

  select count(*) into v_active_count
  from public.business_rate_limit_events
  where business_id=p_business_id and completed_at is null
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
