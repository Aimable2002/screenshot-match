-- Upgrade existing deployments with safe, concurrent video-job leases.
alter table public.video_generation_jobs
  add column if not exists claim_token uuid,
  add column if not exists claimed_at timestamptz,
  add column if not exists lease_expires_at timestamptz;

create index if not exists video_generation_jobs_lease_idx
  on public.video_generation_jobs(status,lease_expires_at,created_at);

create or replace function public.kaliza_claim_video_generation_jobs(
  p_limit integer default 2,
  p_lease_seconds integer default 900
) returns setof public.video_generation_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;

  return query
  with candidates as (
    select id
    from public.video_generation_jobs
    where status in ('pending','processing')
      and (lease_expires_at is null or lease_expires_at < now())
    order by created_at
    for update skip locked
    limit least(greatest(coalesce(p_limit,2),1),10)
  )
  update public.video_generation_jobs jobs
  set status='processing',
      claim_token=gen_random_uuid(),
      claimed_at=now(),
      lease_expires_at=now()+make_interval(secs=>least(greatest(coalesce(p_lease_seconds,900),60),1800)),
      updated_at=now()
  from candidates
  where jobs.id=candidates.id
  returning jobs.*;
end;
$$;

revoke all on function public.kaliza_claim_video_generation_jobs(integer,integer) from public,anon,authenticated;
grant execute on function public.kaliza_claim_video_generation_jobs(integer,integer) to service_role;
