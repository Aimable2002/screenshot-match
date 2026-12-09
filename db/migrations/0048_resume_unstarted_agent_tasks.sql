-- Permit resuming a worker-interrupted task that was queued but had not yet reserved credits.
-- A non-empty execution checkpoint still requires its original reservation.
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
  select * into task_row from public.agent_tasks where id=p_task_id for update;
  if not found or task_row.user_id<>p_user_id then raise exception 'task access denied'; end if;
  if task_row.status<>'paused' then raise exception 'task is not paused'; end if;
  if task_row.reservation_id is null and task_row.execution_checkpoint<>'{}'::jsonb then
    raise exception 'checkpointed task has no retained AI reservation';
  end if;
  update public.agent_tasks
  set status='queued',pause_reason=null,paused_at=null,completed_at=null,
      resume_count=resume_count+1,claimed_at=null,lease_expires_at=null,updated_at=now()
  where id=p_task_id;
  return true;
end;
$$;
revoke all on function public.kaliza_queue_agent_task_resume(uuid,uuid) from public,anon,authenticated;
grant execute on function public.kaliza_queue_agent_task_resume(uuid,uuid) to service_role;
