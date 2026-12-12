alter table public.payment_intents
  add column if not exists provider_charge_id text,
  add column if not exists local_amount_minor bigint,
  add column if not exists local_currency text,
  add column if not exists fx_rate numeric(24,10),
  add column if not exists fx_source text,
  add column if not exists fx_quoted_at timestamptz,
  add column if not exists payment_instruction text;

create index if not exists payment_intents_provider_charge_id_idx
  on public.payment_intents(provider_charge_id)
  where provider_charge_id is not null;

alter table public.payment_intents
  add constraint payment_intents_local_currency_iso_check
  check (local_currency is null or local_currency ~ '^[A-Z]{3}$');

alter table public.payment_intents
  add constraint payment_intents_fx_snapshot_check
  check (
    (local_currency is null and local_amount_minor is null and fx_rate is null)
    or
    (local_currency is not null and local_amount_minor > 0 and fx_rate > 0 and fx_quoted_at is not null)
  );
