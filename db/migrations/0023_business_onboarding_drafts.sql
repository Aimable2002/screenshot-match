create table if not exists public.business_onboarding_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  profile jsonb not null default '{}'::jsonb check (jsonb_typeof(profile) = 'object'),
  current_step integer not null default 0 check (current_step >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.business_onboarding_drafts enable row level security;

drop policy if exists "users manage own onboarding draft" on public.business_onboarding_drafts;
create policy "users manage own onboarding draft"
on public.business_onboarding_drafts
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.business_onboarding_drafts to authenticated;
revoke all on public.business_onboarding_drafts from anon, public;
