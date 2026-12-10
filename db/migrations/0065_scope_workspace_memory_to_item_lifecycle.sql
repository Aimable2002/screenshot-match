-- Memory attached to an idea/project must not become global memory if that item is deleted.
alter table public.workspace_knowledge
  drop constraint if exists workspace_knowledge_workspace_item_id_fkey;
alter table public.workspace_knowledge
  add constraint workspace_knowledge_workspace_item_id_fkey
  foreign key (workspace_item_id) references public.workspace_items(id) on delete cascade;
