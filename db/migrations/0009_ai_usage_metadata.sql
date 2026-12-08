-- Preserve provider-level usage details for multi-call agent tasks.
alter table public.agent_tasks
  add column if not exists provider_usage_details jsonb not null default '[]'::jsonb;
alter table public.business_artifacts
  add column if not exists provider_usage_details jsonb not null default '[]'::jsonb;

create or replace function public.kaliza_settle_ai_credits_with_metadata(
  p_reservation_id uuid,
  p_actual_credits integer,
  p_provider_model text,
  p_provider_request_id text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_provider_cost_usd numeric,
  p_retail_value_usd numeric,
  p_task_type text default 'agent',
  p_metadata jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare settled boolean;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'service role required';
  end if;

  settled := public.kaliza_settle_ai_credits(
    p_reservation_id,
    p_actual_credits,
    p_provider_model,
    p_provider_request_id,
    p_input_tokens,
    p_output_tokens,
    p_provider_cost_usd,
    p_retail_value_usd,
    p_task_type
  );

  if not settled then
    return false;
  end if;

  update public.ai_usage_events
  set metadata = coalesce(p_metadata,'{}'::jsonb)
  where reservation_id = p_reservation_id
    and status = 'succeeded';

  return true;
end;
$$;

revoke all on function public.kaliza_settle_ai_credits_with_metadata(uuid,integer,text,text,integer,integer,numeric,numeric,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.kaliza_settle_ai_credits_with_metadata(uuid,integer,text,text,integer,integer,numeric,numeric,text,jsonb)
  to service_role;
