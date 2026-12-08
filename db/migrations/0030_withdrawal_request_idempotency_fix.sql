create or replace function public.kaliza_request_withdrawal(
  p_user_id uuid,
  p_business_id uuid,
  p_request_id uuid,
  p_amount_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path=public
as $$
declare
  v_owner_id uuid;
  v_currency text;
  v_available bigint;
  v_withdrawal_id uuid;
  v_existing_request_id uuid;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;
  v_owner_id := p_user_id;
  if v_owner_id is null then raise exception 'user is required'; end if;
  if p_request_id is null then raise exception 'withdrawal request id required'; end if;
  if p_amount_minor <= 0 then raise exception 'invalid withdrawal amount'; end if;

  perform 1
  from public.businesses
  where id=p_business_id and owner_id=v_owner_id
  for update;
  if not found then raise exception 'business access denied'; end if;

  select wr.id into v_existing_request_id
  from public.withdrawal_requests wr
  where wr.request_id=p_request_id and wr.user_id=v_owner_id;
  if found then return v_existing_request_id; end if;

  select currency into v_currency
  from public.platform_config
  where id=true;

  select coalesce(sum(case
    when entry_type in ('net_allocation','adjustment','reservation_release') then amount_minor
    when entry_type in ('reservation','ad_spend','withdrawal_freeze','withdrawal_paid') then -amount_minor
    else 0
  end),0)
  into v_available
  from public.ledger_entries
  where business_id=p_business_id;

  if p_amount_minor > v_available then
    raise exception 'withdrawal exceeds available allocation';
  end if;

  insert into public.withdrawal_requests (
    business_id,user_id,request_id,requested_minor,currency,status
  )
  values (
    p_business_id,v_owner_id,p_request_id,p_amount_minor,v_currency,'reconciling'
  )
  returning id into v_withdrawal_id;

  insert into public.ledger_entries (
    business_id,entry_type,amount_minor,currency,idempotency_key,note
  )
  values (
    p_business_id,
    'withdrawal_freeze',
    p_amount_minor,
    v_currency,
    'withdrawal-freeze:'||v_withdrawal_id::text,
    'Funds frozen for withdrawal reconciliation'
  );

  update public.businesses
  set marketing_status='withdrawal_pending',updated_at=now()
  where id=p_business_id;

  update public.campaigns
  set status='paused',pause_reason='withdrawal_request',updated_at=now()
  where business_id=p_business_id and status='active' and manually_paused=false;

  return v_withdrawal_id;
end;
$$;
