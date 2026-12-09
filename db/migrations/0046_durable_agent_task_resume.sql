-- Durable, resumable execution state for all Kaliza agent tasks.
-- A paused task retains its original AI reservation and is never treated as a new task.
alter table public.agent_tasks
  add column if not exists execution_checkpoint jsonb not null default '{}'::jsonb,
  add column if not exists pause_reason text,
  add column if not exists paused_at timestamptz,
  add column if not exists resume_count integer not null default 0,
  add column if not exists lease_expires_at timestamptz;

alter table public.agent_tasks
  drop constraint if exists agent_tasks_status_check;
alter table public.agent_tasks
  add constraint agent_tasks_status_check
  check (status in ('queued','processing','paused','completed','failed','needs_attention'));

alter table public.agent_tasks
  drop constraint if exists agent_tasks_pause_reason_check;
alter table public.agent_tasks
  add constraint agent_tasks_pause_reason_check
  check (
    pause_reason is null or pause_reason in (
      'provider_funding',
      'provider_rate_limit',
      'provider_unavailable',
      'network_interruption',
      'worker_interruption',
      'recoverable_tool_error',
      'manual'
    )
  );

alter table public.agent_tasks
  add constraint agent_tasks_resume_count_check check (resume_count >= 0);

create index if not exists agent_tasks_resumable_idx
  on public.agent_tasks(status, paused_at)
  where status = 'paused';

create index if not exists agent_tasks_expired_lease_idx
  on public.agent_tasks(lease_expires_at)
  where status = 'processing';

create or replace function public.kaliza_queue_agent_task_resume(
  p_task_id uuid,
  p_user_id uuid
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  task_row public.agent_tasks%rowtype;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  select * into task_row from public.agent_tasks where id = p_task_id for update;
  if not found or task_row.user_id <> p_user_id then raise exception 'task access denied'; end if;
  if task_row.status <> 'paused' then raise exception 'task is not paused'; end if;
  if task_row.reservation_id is null then raise exception 'paused task has no retained AI reservation'; end if;
  update public.agent_tasks
  set status = 'queued', pause_reason = null, paused_at = null,
      completed_at = null, resume_count = resume_count + 1,
      claimed_at = null, lease_expires_at = null, updated_at = now()
  where id = p_task_id;
  return true;
end;
$$;
revoke all on function public.kaliza_queue_agent_task_resume(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kaliza_queue_agent_task_resume(uuid, uuid) to service_role;
