-- Agent tasks are created as queued before the background worker claims them.
-- Keep queued as a valid persisted state so task creation does not violate the
-- original status constraint from 0003_operations_engine.sql.
alter table public.agent_tasks
  drop constraint if exists agent_tasks_status_check;

alter table public.agent_tasks
  add constraint agent_tasks_status_check
  check (status in ('queued', 'processing', 'completed', 'failed', 'needs_attention'));
