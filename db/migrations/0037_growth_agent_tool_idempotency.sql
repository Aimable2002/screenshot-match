-- Idempotent persistence for agent-created growth opportunities and experiments.
alter table public.growth_opportunities
  add column if not exists idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 1 and 200);
alter table public.growth_experiments
  add column if not exists idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 1 and 200);

create unique index if not exists growth_opportunities_idempotency_idx
  on public.growth_opportunities (idempotency_key)
  where idempotency_key is not null;
create unique index if not exists growth_experiments_idempotency_idx
  on public.growth_experiments (idempotency_key)
  where idempotency_key is not null;
