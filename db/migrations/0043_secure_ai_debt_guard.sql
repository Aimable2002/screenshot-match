-- The reservation trigger is internal database plumbing, not a public RPC endpoint.
alter function public.kaliza_block_new_ai_tasks_with_debt() security invoker;
revoke all on function public.kaliza_block_new_ai_tasks_with_debt()
  from public, anon, authenticated;
grant execute on function public.kaliza_block_new_ai_tasks_with_debt()
  to service_role;
