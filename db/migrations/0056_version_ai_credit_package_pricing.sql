-- Keep AI top-up catalogue changes versioned and auditable.
alter table public.ai_credit_packages
  add column if not exists pricing_version integer not null default 1;
