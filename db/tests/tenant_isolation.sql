-- Manual integration check for tenant isolation.
-- Safe to run in the Supabase SQL editor: all fixtures are rolled back.
begin;

insert into auth.users (
  id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('f0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'kaliza-isolation-a@example.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('f0000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
   'kaliza-isolation-b@example.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now());

insert into public.businesses (id, owner_id, name)
values
  ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'Isolation Test A'),
  ('f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', 'Isolation Test B');

insert into public.business_conversations (id, business_id, user_id, title)
values
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'Private A'),
  ('f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', 'Private B');

insert into public.business_knowledge (
  business_id, created_by, category, knowledge_key, value, source_type
)
values
  ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001',
   'profile', 'secret_fact', to_jsonb('A-only'::text), 'onboarding'),
  ('f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002',
   'profile', 'secret_fact', to_jsonb('B-only'::text), 'onboarding');

insert into public.business_artifacts (
  business_id, uploaded_by, storage_path, file_name, mime_type, byte_size
)
values
  ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001',
   'f1000000-0000-4000-8000-000000000001/f0000000-0000-4000-8000-000000000001/a.pdf',
   'a.pdf', 'application/pdf', 12),
  ('f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002',
   'f1000000-0000-4000-8000-000000000002/f0000000-0000-4000-8000-000000000002/b.pdf',
   'b.pdf', 'application/pdf', 12);

insert into public.ledger_entries (business_id, entry_type, amount_minor, currency, idempotency_key)
values ('f1000000-0000-4000-8000-000000000001', 'net_allocation', 5000, 'USD', 'isolation-test-a-wallet');

select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

do $$
declare
  v_conversations integer;
  v_knowledge integer;
  v_artifacts integer;
  v_wallet bigint;
  v_cross_business_denied boolean := false;
begin
  select count(*) into v_conversations
  from public.business_conversations
  where business_id in (
    'f1000000-0000-4000-8000-000000000001',
    'f1000000-0000-4000-8000-000000000002'
  );
  if v_conversations <> 1 then
    raise exception 'conversation isolation failed: %', v_conversations;
  end if;

  select count(*) into v_knowledge
  from public.business_knowledge
  where business_id in (
    'f1000000-0000-4000-8000-000000000001',
    'f1000000-0000-4000-8000-000000000002'
  );
  if v_knowledge <> 1 then
    raise exception 'knowledge isolation failed: %', v_knowledge;
  end if;

  select count(*) into v_artifacts
  from public.business_artifacts
  where business_id in (
    'f1000000-0000-4000-8000-000000000001',
    'f1000000-0000-4000-8000-000000000002'
  );
  if v_artifacts <> 1 then
    raise exception 'artifact isolation failed: %', v_artifacts;
  end if;

  select remaining_minor into v_wallet
  from public.kaliza_get_wallet_summary('f1000000-0000-4000-8000-000000000001');
  if v_wallet <> 5000 then
    raise exception 'wallet owner read failed: %', v_wallet;
  end if;

  begin
    perform * from public.kaliza_get_wallet_summary('f1000000-0000-4000-8000-000000000002');
  exception when raise_exception then
    if sqlerrm = 'business access denied' then
      v_cross_business_denied := true;
    else
      raise;
    end if;
  end;
  if not v_cross_business_denied then
    raise exception 'cross-business wallet access was not denied';
  end if;
end;
$$;

rollback;
