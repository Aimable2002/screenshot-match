-- Remember which idea/project a user is working on in an independent conversation.
alter table public.business_conversations
  add column if not exists workspace_item_id uuid
  references public.workspace_items(id) on delete set null;

create index if not exists business_conversations_workspace_item_idx
  on public.business_conversations(workspace_item_id, updated_at desc)
  where workspace_item_id is not null;
