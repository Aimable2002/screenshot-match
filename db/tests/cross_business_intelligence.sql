-- Universal contribution and paid-only access regression test.
-- Run in the Supabase SQL editor; fixtures and configuration changes roll back.

begin;

insert into auth.users (id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('f0000000-0000-4000-8000-000000000011','authenticated','authenticated','intel-a@example.invalid','','{}'::jsonb,'{}'::jsonb,now(),now()),
('f0000000-0000-4000-8000-000000000012','authenticated','authenticated','intel-b@example.invalid','','{}'::jsonb,'{}'::jsonb,now(),now()),
('f0000000-0000-4000-8000-000000000013','authenticated','authenticated','intel-c@example.invalid','','{}'::jsonb,'{}'::jsonb,now(),now());

insert into public.businesses(id,owner_id,name,business_type) values
('f1000000-0000-4000-8000-000000000011','f0000000-0000-4000-8000-000000000011','Intel A','retail'),
('f1000000-0000-4000-8000-000000000012','f0000000-0000-4000-8000-000000000012','Intel B','retail'),
('f1000000-0000-4000-8000-000000000013','f0000000-0000-4000-8000-000000000013','Intel C','retail');

insert into public.subscription_plans(id,code,name,price_minor,currency,billing_period,included_credits,entitlements,active) values
('f6000000-0000-4000-8000-000000000011','intel-free-test','Intel Free Test',0,'USD','monthly',0,'{"shared_intelligence":true}'::jsonb,true),
('f6000000-0000-4000-8000-000000000012','intel-paid-test','Intel Paid Test',1000,'USD','monthly',100,'{"shared_intelligence":true}'::jsonb,true);

insert into public.subscriptions(user_id,plan_id,status,current_period_start,current_period_end) values
('f0000000-0000-4000-8000-000000000011','f6000000-0000-4000-8000-000000000011','active',now(),now()+interval '1 month'),
('f0000000-0000-4000-8000-000000000012','f6000000-0000-4000-8000-000000000012','active',now(),now()+interval '1 month');

update public.platform_config
set intelligence_enabled=true,
    intelligence_min_businesses=3,
    intelligence_min_campaign_days=1,
    intelligence_lookback_days=90,
    intelligence_pattern_ttl_days=30
where id=true;

insert into public.campaigns(id,business_id,created_by,provider,name,objective,status,budget_minor,reserved_minor,currency) values
('f2000000-0000-4000-8000-000000000011','f1000000-0000-4000-8000-000000000011','f0000000-0000-4000-8000-000000000011','superclerk','Intel campaign A','traffic','active',10000,0,'USD'),
('f2000000-0000-4000-8000-000000000012','f1000000-0000-4000-8000-000000000012','f0000000-0000-4000-8000-000000000012','superclerk','Intel campaign B','traffic','active',10000,0,'USD'),
('f2000000-0000-4000-8000-000000000013','f1000000-0000-4000-8000-000000000013','f0000000-0000-4000-8000-000000000013','superclerk','Intel campaign C','traffic','active',10000,0,'USD');

-- No preference/consent rows are inserted: eligible businesses contribute universally.
insert into public.campaign_performance(business_id,campaign_id,date,impressions,reach,clicks,landing_page_views,spend_minor,results,frequency,raw_metrics) values
('f1000000-0000-4000-8000-000000000011','f2000000-0000-4000-8000-000000000011',current_date-1,1000,900,20,10,500,2,1.5,'{}'::jsonb),
('f1000000-0000-4000-8000-000000000012','f2000000-0000-4000-8000-000000000012',current_date-1,2000,1800,30,15,700,3,1.6,'{}'::jsonb),
('f1000000-0000-4000-8000-000000000013','f2000000-0000-4000-8000-000000000013',current_date-1,1500,1300,25,12,600,2,1.7,'{}'::jsonb);

do $test$
declare n integer;
begin
  select count(*) into n
  from public.intelligence_patterns
  where published=true and business_type_key='retail';
  if n <> 3 then
    raise exception 'expected 3 universal aggregate patterns, got %', n;
  end if;
end $test$;

-- Free user contributes but cannot read the aggregate patterns.
select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

do $test$
declare n integer; allowed boolean;
begin
  select count(*) into n from public.intelligence_patterns where business_type_key='retail';
  if n <> 0 then raise exception 'free user read premium patterns: %', n; end if;
  select public.kaliza_has_shared_intelligence_access() into allowed;
  if allowed is distinct from false then raise exception 'free user was incorrectly entitled'; end if;
  if has_table_privilege('authenticated','public.business_intelligence_preferences','UPDATE') then
    raise exception 'end users can still change contribution preferences';
  end if;
end $test$;

-- Paid user with an explicit entitlement can read the same published aggregate.
select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000012', true);

do $test$
declare n integer; allowed boolean;
begin
  select count(*) into n from public.intelligence_patterns where business_type_key='retail';
  if n <> 3 then raise exception 'paid entitled user could not read all 3 patterns: %', n; end if;
  select public.kaliza_has_shared_intelligence_access() into allowed;
  if allowed is distinct from true then raise exception 'paid user entitlement was not recognized'; end if;
end $test$;

reset role;
rollback;
