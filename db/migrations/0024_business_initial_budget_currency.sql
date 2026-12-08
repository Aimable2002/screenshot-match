alter table public.businesses
  add column if not exists initial_budget_currency text;
