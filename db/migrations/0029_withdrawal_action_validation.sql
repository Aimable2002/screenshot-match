create or replace function public.kaliza_admin_withdrawal_action(
  p_withdrawal_id uuid,
  p_action text,
  p_admin_note text default null,
  p_payout_reference text default null
)
returns boolean
language plpgsql
security definer
set search_path=public
as $$
declare
  w public.withdrawal_requests%rowtype;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_action='resolve' and nullif(btrim(p_admin_note),'') is null then
    raise exception 'administrator reconciliation note required';
  end if;
  if p_action='paid' and nullif(btrim(p_payout_reference),'') is null then
    raise exception 'payout reference required';
  end if;

  select * into w from public.withdrawal_requests where id=p_withdrawal_id for update;
  if not found then raise exception 'withdrawal not found'; end if;

  if p_action='resolve' and w.status='reconciling' then
    update public.withdrawal_requests set status='requested',admin_note=p_admin_note where id=w.id;
  elsif p_action='approve' and w.status='requested' then
    update public.withdrawal_requests set status='approved',approved_minor=requested_minor,admin_note=p_admin_note where id=w.id;
  elsif p_action='processing' and w.status='approved' then
    update public.withdrawal_requests set status='processing',admin_note=p_admin_note where id=w.id;
  elsif p_action='reject' and w.status in ('requested','reconciling','approved') then
    insert into public.ledger_entries(business_id,entry_type,amount_minor,currency,idempotency_key,note)
      values(w.business_id,'withdrawal_freeze',-w.requested_minor,w.currency,'withdrawal-release:'||w.id::text,'Withdrawal rejected; frozen amount released');
    update public.withdrawal_requests set status='rejected',admin_note=p_admin_note,processed_at=now() where id=w.id;
    update public.businesses set marketing_status='paused',updated_at=now() where id=w.business_id;
  elsif p_action='paid' and w.status in ('approved','processing') then
    insert into public.ledger_entries(business_id,entry_type,amount_minor,currency,idempotency_key,note)
      values
        (w.business_id,'withdrawal_freeze',-w.requested_minor,w.currency,'withdrawal-release:'||w.id::text,'Withdrawal freeze cleared on confirmed payout'),
        (w.business_id,'withdrawal_paid',coalesce(w.approved_minor,w.requested_minor),w.currency,'withdrawal-paid:'||w.id::text,'Manually processed payout confirmed by administrator');
    update public.withdrawal_requests set status='paid',payout_reference=btrim(p_payout_reference),admin_note=p_admin_note,processed_at=now() where id=w.id;
    update public.businesses set marketing_status='paused',updated_at=now() where id=w.business_id;
  else
    raise exception 'invalid withdrawal transition';
  end if;
  return true;
end;
$$;
