-- Tighten growth-learning deletion semantics and index all new foreign keys.
-- User deletion should cascade with owned business records rather than be blocked
-- by creator references; the composite opportunity link needs its own index.

alter table public.growth_opportunities
  drop constraint if exists growth_opportunities_created_by_fkey;
alter table public.growth_opportunities
  add constraint growth_opportunities_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete cascade;

alter table public.growth_experiments
  drop constraint if exists growth_experiments_created_by_fkey;
alter table public.growth_experiments
  add constraint growth_experiments_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete cascade;

create index if not exists growth_opportunities_created_by_idx
  on public.growth_opportunities (created_by);
create index if not exists growth_experiments_created_by_idx
  on public.growth_experiments (created_by);
create index if not exists growth_experiments_opportunity_business_idx
  on public.growth_experiments (opportunity_id, business_id)
  where opportunity_id is not null;
