-- Prevent campaign launches while a business is frozen by the low-balance policy.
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
  if marketing_state in ('withdrawal_pending','provider_pause_pending','low_balance') then
    raise exception 'marketing is blocked pending withdrawal, provider or low-balance reconciliation';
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
