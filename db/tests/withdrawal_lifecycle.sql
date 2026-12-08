-- Manual financial state-machine test. All fixture rows are rolled back.
begin;

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values (
  'f3000000-0000-4000-8000-000000000001',
  'authenticated',
  'authenticated',
  'kaliza-withdrawal-test@example.invalid',
  '',
  '{}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
);

insert into public.businesses (id, owner_id, name)
values (
  'f4000000-0000-4000-8000-000000000001',
  'f3000000-0000-4000-8000-000000000001',
  'Withdrawal Lifecycle Test'
);

insert into public.ledger_entries (business_id, entry_type, amount_minor, currency, idempotency_key)
values (
  'f4000000-0000-4000-8000-000000000001',
  'net_allocation',
  10000,
  'USD',
  'withdrawal-lifecycle-test-allocation'
);

select set_config('request.jwt.claim.role', 'service_role', true);

do $$
declare
  v_request uuid := 'f5000000-0000-4000-8000-000000000001';
  v_withdrawal_id uuid;
  v_retry_id uuid;
  v_status text;
  v_reference text;
  v_marketing_status text;
  v_freeze_total bigint;
  v_paid_total bigint;
  v_rejected_missing_note boolean := false;
  v_rejected_missing_reference boolean := false;
  v_rejected_duplicate_paid boolean := false;
begin
  v_withdrawal_id := public.kaliza_request_withdrawal(
    'f3000000-0000-4000-8000-000000000001',
    'f4000000-0000-4000-8000-000000000001',
    v_request,
    5000
  );
  v_retry_id := public.kaliza_request_withdrawal(
    'f3000000-0000-4000-8000-000000000001',
    'f4000000-0000-4000-8000-000000000001',
    v_request,
    5000
  );
  if v_withdrawal_id <> v_retry_id then
    raise exception 'withdrawal retry did not return the original request';
  end if;
  if (select count(*) from public.ledger_entries where idempotency_key='withdrawal-freeze:'||v_withdrawal_id::text) <> 1 then
    raise exception 'withdrawal retry duplicated the freeze ledger entry';
  end if;

  begin
    perform public.kaliza_admin_withdrawal_action(v_withdrawal_id, 'resolve', null, null);
  exception when raise_exception then
    if sqlerrm = 'administrator reconciliation note required' then
      v_rejected_missing_note := true;
    else
      raise;
    end if;
  end;
  if not v_rejected_missing_note then raise exception 'resolve accepted a missing admin note'; end if;

  perform public.kaliza_admin_withdrawal_action(
    v_withdrawal_id, 'resolve', 'Meta pause and delayed spend reconciled', null
  );
  perform public.kaliza_admin_withdrawal_action(v_withdrawal_id, 'approve', 'Recoverable amount verified', null);
  perform public.kaliza_admin_withdrawal_action(v_withdrawal_id, 'processing', 'Manual transfer started', null);

  begin
    perform public.kaliza_admin_withdrawal_action(v_withdrawal_id, 'paid', 'Payout complete', null);
  exception when raise_exception then
    if sqlerrm = 'payout reference required' then
      v_rejected_missing_reference := true;
    else
      raise;
    end if;
  end;
  if not v_rejected_missing_reference then raise exception 'paid accepted a missing payout reference'; end if;

  perform public.kaliza_admin_withdrawal_action(
    v_withdrawal_id, 'paid', 'Payout complete', 'BANK-TRANSFER-TEST-001'
  );

  begin
    perform public.kaliza_admin_withdrawal_action(
      v_withdrawal_id, 'paid', 'Duplicate payout', 'BANK-TRANSFER-TEST-002'
    );
  exception when raise_exception then
    if sqlerrm = 'invalid withdrawal transition' then
      v_rejected_duplicate_paid := true;
    else
      raise;
    end if;
  end;
  if not v_rejected_duplicate_paid then raise exception 'duplicate payout transition was accepted'; end if;

  select status,payout_reference into v_status,v_reference
  from public.withdrawal_requests where id=v_withdrawal_id;
  if v_status <> 'paid' or v_reference <> 'BANK-TRANSFER-TEST-001' then
    raise exception 'withdrawal terminal state or payout reference is incorrect';
  end if;

  select marketing_status into v_marketing_status
  from public.businesses where id='f4000000-0000-4000-8000-000000000001';
  if v_marketing_status <> 'paused' then
    raise exception 'marketing unexpectedly resumed after payout';
  end if;

  select coalesce(sum(amount_minor),0) into v_freeze_total
  from public.ledger_entries
  where business_id='f4000000-0000-4000-8000-000000000001' and entry_type='withdrawal_freeze';
  select coalesce(sum(amount_minor),0) into v_paid_total
  from public.ledger_entries
  where business_id='f4000000-0000-4000-8000-000000000001' and entry_type='withdrawal_paid';
  if v_freeze_total <> 0 or v_paid_total <> 5000 then
    raise exception 'withdrawal ledger reconciliation is incorrect: freeze %, paid %', v_freeze_total, v_paid_total;
  end if;
end;
$$;

rollback;
