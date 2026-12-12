-- New catalogue identities preserve historical plans, subscriptions and pending checkouts.
-- No provider rates, usage multipliers or existing credit grants are changed.
begin;
insert into public.subscription_plans(code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,active,sort_order)
select 'campaign_starter_2026','Campaign Starter','An affordable starting point for businesses that want to establish their marketing presence and launch their first campaigns with AI assistance.',10000,'RWF',0,'monthly',
 coalesce((select included_credits from public.subscription_plans where code='starter'),0),
 coalesce((select entitlements from public.subscription_plans where code='starter'),'{}'::jsonb) || '{"public_visible": true, "ai_operating_capacity": "Essential AI operating capacity", "features": ["Essential business research and marketing strategy", "AI-assisted campaign preparation and publishing", "Basic campaign monitoring"], "connected_account_allowance": 1}'::jsonb,
 5,10,0,0,true,0
on conflict(code) do nothing;
insert into public.subscription_plans(code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,active,sort_order)
select 'starter_2026','Starter','For growing businesses that need more consistent content production and AI-powered marketing support.',35000,'RWF',0,'monthly',
 coalesce((select included_credits from public.subscription_plans where code='starter'),0),
 coalesce((select entitlements from public.subscription_plans where code='starter'),'{}'::jsonb) || '{"public_visible": true, "ai_operating_capacity": "Increased AI operating capacity", "features": ["More in-depth business research and marketing strategy", "AI-assisted campaign preparation and publishing", "Campaign performance monitoring and recommendations"]}'::jsonb,
 30,50,0,0,true,1
on conflict(code) do nothing;
insert into public.subscription_plans(code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,active,sort_order)
select 'growth_2026','Growth','For businesses ready to scale their marketing with regular video content, stronger creative testing and more active campaign optimization.',75000,'RWF',0,'monthly',
 coalesce((select included_credits from public.subscription_plans where code='growth'),0),
 coalesce((select entitlements from public.subscription_plans where code='growth'),'{}'::jsonb) || '{"public_visible": true, "ai_operating_capacity": "Greater AI operating capacity than Starter", "features": ["Advanced business and audience research", "Creative variations and campaign experimentation", "More frequent campaign monitoring and optimization"], "video_duration_seconds": 10, "video_resolution": "1080p", "video_sound": true}'::jsonb,
 50,75,5,5,true,2
on conflict(code) do nothing;
insert into public.subscription_plans(code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,active,sort_order)
select 'business_2026','Business','A more comprehensive AI marketing operation for businesses that need consistent high-volume creative production and active campaign management.',100000,'RWF',0,'monthly',
 coalesce((select included_credits from public.subscription_plans where code='business'),0),
 coalesce((select entitlements from public.subscription_plans where code='business'),'{}'::jsonb) || '{"public_visible": true, "ai_operating_capacity": "Higher AI operating capacity than Growth", "features": ["Deeper marketing research and strategy", "More creative variations and campaign testing", "More frequent monitoring and optimization", "Increased operational capacity"], "video_duration_seconds": 10, "video_resolution": "1080p", "video_sound": true}'::jsonb,
 75,100,10,10,true,3
on conflict(code) do nothing;
insert into public.subscription_plans(code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,active,sort_order)
select 'business_plus_2026','Business Plus','Kaliza’s highest-capacity package for businesses that want a much more active AI-operated marketing operation with substantial creative production and campaign intelligence.',200000,'RWF',0,'monthly',
 coalesce((select included_credits from public.subscription_plans where code='businessplus'),0),
 coalesce((select entitlements from public.subscription_plans where code='businessplus'),'{}'::jsonb) || '{"public_visible": true, "ai_operating_capacity": "Highest AI operating capacity among the packages", "features": ["Extensive business, audience and market research", "High-volume creative production and experimentation", "More frequent campaign monitoring and optimization", "Greater automation and operational capacity"], "video_duration_seconds": 10, "video_resolution": "1080p", "video_sound": true}'::jsonb,
 150,200,20,20,true,4
on conflict(code) do nothing;

-- Retire legacy offers only from NEW sales. Their IDs and original terms remain intact.
update public.subscription_plans set active=false,updated_at=now()
where active and code not in ('campaign_starter_2026','starter_2026','growth_2026','business_2026','business_plus_2026');

create index if not exists image_jobs_user_period_idx on public.image_generation_jobs(user_id,created_at);
create index if not exists video_jobs_user_period_idx on public.video_generation_jobs(user_id,created_at);

-- Serialize all image/video reservations against the same paid period across all businesses.
create or replace function public.kaliza_enforce_production_allowance()
returns trigger language plpgsql security definer set search_path=public as $$
declare
 s public.subscriptions%rowtype;
 terms jsonb;
 ent jsonb;
 cap integer;
 used bigint;
begin
 if TG_OP='UPDATE' then
   if new.user_id is distinct from old.user_id or new.business_id is distinct from old.business_id
      or new.created_at is distinct from old.created_at then
     raise exception 'Production job ownership and allowance period are immutable';
   end if;
   if old.status <> 'failed' or new.status = 'failed' then return new; end if;
 end if;
 if new.status = 'failed' then return new; end if;
 select * into s from public.subscriptions
 where user_id=new.user_id and status='active' and current_period_start <= now() and current_period_end > now()
 for update;
 if not found then raise exception 'An active subscription is required for creative production'; end if;
 select coalesce(s.plan_snapshot,to_jsonb(sp)) into terms from public.subscription_plans sp where sp.id=s.plan_id;
 ent := coalesce(terms->'entitlements','{}'::jsonb);
 if TG_TABLE_NAME='image_generation_jobs' then
   cap := (terms->>'image_commitment_max')::integer;
   select count(*) into used from public.image_generation_jobs
   where user_id=new.user_id and created_at>=s.current_period_start and created_at<s.current_period_end
     and status <> 'failed' and id<>new.id;
 else
   cap := (terms->>'video_commitment_max')::integer;
   select count(*) into used from public.video_generation_jobs
   where user_id=new.user_id and created_at>=s.current_period_start and created_at<s.current_period_end
     and status <> 'failed' and id<>new.id;
   if ent ? 'video_duration_seconds' and new.duration_seconds <> (ent->>'video_duration_seconds')::integer then
     raise exception 'Video duration does not match the purchased package';
   end if;
   if ent ? 'video_resolution' and new.resolution <> ent->>'video_resolution' then
     raise exception 'Video resolution does not match the purchased package';
   end if;
   if ent ? 'video_sound' and new.generate_audio is distinct from (ent->>'video_sound')::boolean then
     raise exception 'Video sound does not match the purchased package';
   end if;
 end if;
 if cap is not null and used >= cap then
   raise exception 'Monthly % allowance reached (% included)', case when TG_TABLE_NAME='image_generation_jobs' then 'image' else 'video' end, cap;
 end if;
 return new;
end $$;
revoke all on function public.kaliza_enforce_production_allowance() from public,anon,authenticated;
grant execute on function public.kaliza_enforce_production_allowance() to service_role;
drop trigger if exists enforce_image_package_allowance on public.image_generation_jobs;
create trigger enforce_image_package_allowance before insert or update on public.image_generation_jobs
for each row execute function public.kaliza_enforce_production_allowance();
drop trigger if exists enforce_video_package_allowance on public.video_generation_jobs;
create trigger enforce_video_package_allowance before insert or update on public.video_generation_jobs
for each row execute function public.kaliza_enforce_production_allowance();
-- Deactivating a catalogue offer must not revoke an existing paid customer's access.
create or replace function private.kaliza_has_shared_intelligence_access()
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists (
  select 1 from public.subscriptions s join public.subscription_plans sp on sp.id=s.plan_id
  where s.user_id=auth.uid() and s.status='active' and s.current_period_end>now()
  and coalesce((s.plan_snapshot->>'price_minor')::bigint,sp.price_minor)>0
  and coalesce(s.plan_snapshot->'entitlements',sp.entitlements) @> '{"shared_intelligence":true}'::jsonb
 );
$$;
revoke all on function private.kaliza_has_shared_intelligence_access() from public,anon;
grant execute on function private.kaliza_has_shared_intelligence_access() to authenticated;
commit;
