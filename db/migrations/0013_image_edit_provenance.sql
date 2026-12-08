alter table public.image_generation_jobs
  add column if not exists source_creative_id uuid references public.business_creatives(id) on delete set null;
create index if not exists image_generation_jobs_source_creative_idx
  on public.image_generation_jobs(source_creative_id)
  where source_creative_id is not null;
