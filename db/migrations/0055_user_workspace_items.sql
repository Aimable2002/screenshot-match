-- User-owned ideas and projects can exist before a business is created.
-- Business records remain separate and can be linked later without losing history.
create table if not exists public.workspace_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('exploration', 'idea', 'project')),
  title text not null check (char_length(trim(title)) between 1 and 160),
  description text,
  status text not null default 'active' check (status in ('active', 'archived', 'converted')),
  linked_business_id uuid references public.businesses(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists workspace_items_owner_updated_idx on public.workspace_items (owner_id, updated_at desc);
alter table public.workspace_items enable row level security;
drop policy if exists "Users can read their workspace items" on public.workspace_items;
create policy "Users can read their workspace items" on public.workspace_items for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "Users can create their workspace items" on public.workspace_items;
create policy "Users can create their workspace items" on public.workspace_items for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "Users can update their workspace items" on public.workspace_items;
create policy "Users can update their workspace items" on public.workspace_items for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Users can delete their workspace items" on public.workspace_items;
create policy "Users can delete their workspace items" on public.workspace_items for delete to authenticated using (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.workspace_items to authenticated;

alter table public.workspace_items add column if not exists category text;


-- Enforce that a linked business belongs to the same user who owns the idea/project.
create or replace function public.validate_workspace_item_business_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.linked_business_id is not null and not exists (
    select 1 from public.businesses b
    where b.id = new.linked_business_id and b.owner_id = new.owner_id
  ) then
    raise exception 'The linked business must belong to the workspace item owner.';
  end if;
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists workspace_items_validate_business_link on public.workspace_items;
create trigger workspace_items_validate_business_link
before insert or update of linked_business_id, owner_id, title, description, category, status
on public.workspace_items
for each row execute function public.validate_workspace_item_business_link();
