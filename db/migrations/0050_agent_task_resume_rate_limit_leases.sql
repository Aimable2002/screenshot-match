-- Track the currently active concurrency lease independently from the task's stable request ID.
alter table public.agent_tasks
  add column if not exists active_rate_limit_request_id uuid;
