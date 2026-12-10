-- Preserve the selected idea/project context across worker retries and task resumes.
alter table public.agent_tasks
  add column if not exists workspace_item_id uuid references public.workspace_items(id) on delete set null;
create index if not exists agent_tasks_workspace_item_idx
  on public.agent_tasks(workspace_item_id, created_at desc)
  where workspace_item_id is not null;
