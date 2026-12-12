-- Package entitlements determine whether a service is available.
-- Production commitments describe included capacity, not a hard stop: once included
-- capacity is used, customers may continue with the same shared AI-credit pool.
create or replace function public.kaliza_enforce_production_allowance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.subscriptions%rowtype;
  terms jsonb;
  ent jsonb;
  cap integer;
begin
  if TG_OP = 'UPDATE' then
    if new.user_id is distinct from old.user_id
      or new.business_id is distinct from old.business_id
      or new.created_at is distinct from old.created_at then
      raise exception 'Production job ownership and allowance period are immutable';
    end if;
    if old.status <> 'failed' or new.status = 'failed' then
      return new;
    end if;
  end if;

  if new.status = 'failed' then
    return new;
  end if;

  select *
  into s
  from public.subscriptions
  where user_id = new.user_id
    and status = 'active'
    and current_period_start <= now()
    and current_period_end > now()
  for update;

  if not found then
    raise exception 'KALIZA_UPGRADE_REQUIRED:active_subscription';
  end if;

  select coalesce(s.plan_snapshot, to_jsonb(sp))
  into terms
  from public.subscription_plans sp
  where sp.id = s.plan_id;

  ent := coalesce(terms->'entitlements', '{}'::jsonb);

  if TG_TABLE_NAME = 'image_generation_jobs' then
    cap := nullif(terms->>'image_commitment_max', '')::integer;
    if cap = 0 then
      raise exception 'KALIZA_UPGRADE_REQUIRED:image_generation';
    end if;
  else
    cap := nullif(terms->>'video_commitment_max', '')::integer;
    if cap = 0 then
      raise exception 'KALIZA_UPGRADE_REQUIRED:video_generation';
    end if;

    if ent ? 'video_duration_seconds'
      and new.duration_seconds <> (ent->>'video_duration_seconds')::integer then
      raise exception 'KALIZA_UPGRADE_REQUIRED:video_specification';
    end if;
    if ent ? 'video_resolution'
      and new.resolution <> ent->>'video_resolution' then
      raise exception 'KALIZA_UPGRADE_REQUIRED:video_specification';
    end if;
    if ent ? 'video_sound'
      and new.generate_audio is distinct from (ent->>'video_sound')::boolean then
      raise exception 'KALIZA_UPGRADE_REQUIRED:video_specification';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.kaliza_enforce_production_allowance() from public, anon, authenticated;
grant execute on function public.kaliza_enforce_production_allowance() to service_role;
