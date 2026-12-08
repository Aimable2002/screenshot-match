-- All new and persisted payment intents use Flutterwave v4.
-- The current database was checked before this migration: no v3 intents exist.
do $$
begin
  if exists (select 1 from public.payment_intents where provider_version <> 'v4') then
    raise exception 'Cannot enforce Flutterwave v4-only payments while legacy payment intents remain';
  end if;
end $$;

alter table public.payment_intents
  drop constraint if exists payment_intents_provider_version_check;
alter table public.payment_intents
  add constraint payment_intents_provider_version_check check (provider_version = 'v4');
alter table public.payment_intents alter column provider_version set default 'v4';
