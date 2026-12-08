-- Business-scoped experiment learning regression test.
-- Run in Supabase SQL editor; fixtures and configuration changes are rolled back.

begin;

insert into auth.users (id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('f3000000-0000-4000-8000-000000000011','authenticated','authenticated','learn-a@example.invalid','','{}'::jsonb,'{}'::jsonb,now(),now()),
('f3000000-0000-4000-8000-000000000012','authenticated','authenticated','learn-b@example.invalid','','{}'::jsonb,'{}'::jsonb,now(),now());

insert into public.businesses(id,owner_id,name,business_type) values
('f4000000-0000-4000-8000-000000000011','f3000000-0000-4000-8000-000000000011','Learning A','retail'),
('f4000000-0000-4000-8000-000000000012','f3000000-0000-4000-8000-000000000012','Learning B','retail');

insert into public.growth_opportunities (
  id,business_id,created_by,title,hypothesis,evidence_type,evidence_summary,idempotency_key
) values
('f5000000-0000-4000-8000-000000000011','f4000000-0000-4000-8000-000000000011','f3000000-0000-4000-8000-000000000011','Clarify offer','A clearer offer may improve qualified enquiries.','business_context','The offer is not yet described.','test-opportunity-a'),
('f5000000-0000-4000-8000-000000000012','f4000000-0000-4000-8000-000000000012','f3000000-0000-4000-8000-000000000012','Review audience','A clearer audience may improve message relevance.','business_context','The target customer is not yet confirmed.','test-opportunity-b');

do $test$
begin
  begin
    insert into public.growth_opportunities (
      business_id,created_by,title,hypothesis,idempotency_key
    ) values (
      'f4000000-0000-4000-8000-000000000011',
      'f3000000-0000-4000-8000-000000000011',
      'Duplicate request','A duplicate should be rejected.','test-opportunity-a'
    );
    raise exception 'duplicate opportunity idempotency key was accepted';
  exception when unique_violation then
    null;
  end;
end $test$;

update public.platform_config
set learning_min_completed_experiments=3,
    learning_min_confidence=0.700,
    learning_pattern_ttl_days=90
where id=true;

insert into public.growth_experiments (
  business_id,opportunity_id,idempotency_key,created_by,title,hypothesis,experiment_type,status,outcome,
  evidence_source,evidence_summary,confidence,started_at,completed_at
) values
('f4000000-0000-4000-8000-000000000011','f5000000-0000-4000-8000-000000000011','test-experiment-a1','f3000000-0000-4000-8000-000000000011','Offer test 1','A clearer offer may improve enquiries.','offer_test','completed','success','owner_reported','Owner recorded more qualified enquiries.',0.8,now()-interval '10 days',now()),
('f4000000-0000-4000-8000-000000000011','f5000000-0000-4000-8000-000000000011','test-experiment-a2','f3000000-0000-4000-8000-000000000011','Offer test 2','A clearer offer may improve enquiries.','offer_test','completed','mixed','owner_reported','Owner recorded mixed response.',0.8,now()-interval '8 days',now()),
('f4000000-0000-4000-8000-000000000011','f5000000-0000-4000-8000-000000000011','test-experiment-a3','f3000000-0000-4000-8000-000000000011','Offer test 3','A clearer offer may improve enquiries.','offer_test','completed','success','owner_reported','Owner recorded more qualified enquiries.',0.9,now()-interval '5 days',now()),
('f4000000-0000-4000-8000-000000000012','f5000000-0000-4000-8000-000000000012','test-experiment-b1','f3000000-0000-4000-8000-000000000012','Other test','A different business may see a result.','offer_test','completed','success','owner_reported','Other owner result.',0.9,now()-interval '5 days',now());

do $test$
begin
  begin
    insert into public.growth_experiments (
      business_id,opportunity_id,idempotency_key,created_by,title,hypothesis
    ) values (
      'f4000000-0000-4000-8000-000000000011',
      'f5000000-0000-4000-8000-000000000011',
      'test-experiment-a1',
      'f3000000-0000-4000-8000-000000000011',
      'Duplicate experiment','A duplicate should be rejected.'
    );
    raise exception 'duplicate experiment idempotency key was accepted';
  exception when unique_violation then
    null;
  end;
end $test$;

do $test$
declare n integer;
begin
  select count(*) into n from public.business_learning_patterns
  where business_id='f4000000-0000-4000-8000-000000000011'
    and experiment_type='offer_test' and evidence_source='owner_reported'
    and sample_size=3 and positive_count=2;
  if n <> 1 then raise exception 'expected one business-local learning pattern, got %', n; end if;
  select count(*) into n from public.business_learning_patterns
  where business_id='f4000000-0000-4000-8000-000000000012';
  if n <> 0 then raise exception 'business B should not inherit business A pattern, got %', n; end if;
end $test$;

select set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;

do $test$
declare n integer;
begin
  select count(*) into n from public.growth_experiments
  where business_id in ('f4000000-0000-4000-8000-000000000011','f4000000-0000-4000-8000-000000000012');
  if n <> 3 then raise exception 'tenant isolation failed for experiments: %', n; end if;
  select count(*) into n from public.business_learning_patterns
  where business_id='f4000000-0000-4000-8000-000000000011';
  if n <> 1 then raise exception 'owner could not read own learning pattern: %', n; end if;
  select count(*) into n from public.growth_opportunities
  where business_id in ('f4000000-0000-4000-8000-000000000011','f4000000-0000-4000-8000-000000000012');
  if n <> 1 then raise exception 'opportunity tenant isolation failed: %', n; end if;
end $test$;

reset role;

-- The business-local pattern disappears immediately when the evidence falls below threshold.
delete from public.growth_experiments
where business_id='f4000000-0000-4000-8000-000000000011'
  and title='Offer test 3';

do $test$
declare n integer;
begin
  select count(*) into n from public.business_learning_patterns
  where business_id='f4000000-0000-4000-8000-000000000011';
  if n <> 0 then raise exception 'pattern remained after evidence dropped below threshold: %', n; end if;
end $test$;

rollback;
