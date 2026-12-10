-- Private, durable memory for users who are exploring ideas or projects
-- before they create a business. Business knowledge remains in its existing table.
create table if not exists public.workspace_knowledge (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  workspace_item_id uuid references public.workspace_items(id) on delete set null,
  conversation_id uuid references public.business_conversations(id) on delete set null,
  source_message_id uuid references public.business_messages(id) on delete set null,
  category text not null check (char_length(trim(category)) between 1 and 80),
  knowledge_key text not null check (char_length(trim(knowledge_key)) between 1 and 160),
  value jsonb not null,
  confidence numeric(4,3) not null default 0.700 check (confidence between 0 and 1),
  fact_status text not null default 'needs_confirmation'
    check (fact_status in ('confirmed','assumption','needs_confirmation','conflicted','stale')),
  source_type text not null default 'conversation'
    check (source_type in ('conversation','owner_input','research','agent_inference')),
  source_id text,
  version integer not null default 1 check (version > 0),
  supersedes_id uuid references public.workspace_knowledge(id) on delete set null,
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists workspace_knowledge_owner_updated_idx
  on public.workspace_knowledge(owner_id, updated_at desc);
create index if not exists workspace_knowledge_item_status_idx
  on public.workspace_knowledge(workspace_item_id, fact_status, updated_at desc)
  where workspace_item_id is not null;
create unique index if not exists workspace_knowledge_version_unique_idx
  on public.workspace_knowledge(
    owner_id,
    coalesce(workspace_item_id, '00000000-0000-0000-0000-000000000000'::uuid),
    knowledge_key,
    version
  );
create unique index if not exists workspace_knowledge_source_unique_idx
  on public.workspace_knowledge(owner_id, source_id)
  where source_id is not null;

alter table public.workspace_knowledge enable row level security;
drop policy if exists "Users can read their workspace knowledge" on public.workspace_knowledge;
create policy "Users can read their workspace knowledge"
  on public.workspace_knowledge for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.workspace_knowledge from public, anon, authenticated;
grant select on public.workspace_knowledge to authenticated;
grant all on public.workspace_knowledge to service_role;
