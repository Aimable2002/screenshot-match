-- Independent agent tasks use the same durable tool audit log as business tasks.
-- The task and conversation remain user-owned; a null business_id is not a synthetic business.
alter table public.agent_task_events alter column business_id drop not null;

create index if not exists agent_task_events_user_workspace_idx
  on public.agent_task_events(task_id, started_at)
  where business_id is null;

-- The business-scoped unique key does not protect rows where business_id is NULL.
-- User/request idempotency is enforced separately for independent workspaces.
create unique index if not exists agent_tasks_user_workspace_request_idx
  on public.agent_tasks(user_id, request_id)
  where business_id is null;

-- Keep service-role writes and business-owner reads intact while allowing the
-- independent workspace to read its own task audit trail if that UI is enabled later.
drop policy if exists "users read own workspace agent events" on public.agent_task_events;
create policy "users read own workspace agent events"
  on public.agent_task_events for select to authenticated
  using (
    business_id is null
    and exists (
      select 1 from public.agent_tasks t
      where t.id = task_id and t.user_id = (select auth.uid())
    )
  );
