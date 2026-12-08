-- Keep provider pricing, reconciliation payloads and internal IDs server-only.
alter table public.withdrawal_requests
  add column if not exists customer_message text;

revoke select on public.agent_tasks from anon, authenticated;
grant select (id, status, result_text, error_code) on public.agent_tasks to authenticated;

revoke select on public.ai_usage_events from anon, authenticated;
grant select (
  id,
  task_type,
  provider_model,
  input_tokens,
  output_tokens,
  credits_charged,
  status,
  created_at
) on public.ai_usage_events to authenticated;

revoke select on public.business_artifacts from anon, authenticated;
grant select (
  id,
  business_id,
  file_name,
  mime_type,
  byte_size,
  processing_status,
  last_error,
  extracted_text,
  created_at
) on public.business_artifacts to authenticated;

revoke select on public.business_creatives from anon, authenticated;
grant select (
  id,
  business_id,
  media_type,
  status,
  prompt,
  provider_model,
  public_url,
  content_type,
  file_size_bytes,
  created_at
) on public.business_creatives to authenticated;

revoke select on public.video_generation_jobs from anon, authenticated;
grant select (
  id,
  business_id,
  prompt,
  provider_model,
  status,
  error_message,
  created_at,
  public_url
) on public.video_generation_jobs to authenticated;

revoke select on public.image_generation_jobs from anon, authenticated;
drop policy if exists "authenticated_read_all" on public.image_generation_jobs;

revoke select on public.agent_task_events from anon, authenticated;
drop policy if exists "authenticated_read_all" on public.agent_task_events;

revoke select on public.ai_usage_events from anon, authenticated;
grant select (
  id,
  task_type,
  provider_model,
  input_tokens,
  output_tokens,
  credits_charged,
  status,
  created_at
) on public.ai_usage_events to authenticated;

revoke select on public.payment_intents from anon, authenticated;
grant select (
  id,
  business_id,
  purpose,
  status,
  amount_minor,
  currency,
  created_at,
  reference
) on public.payment_intents to authenticated;

revoke select on public.subscriptions from anon, authenticated;
grant select (
  id,
  plan_id,
  status,
  current_period_start,
  current_period_end,
  created_at
) on public.subscriptions to authenticated;

revoke select on public.withdrawal_requests from anon, authenticated;
grant select (
  id,
  business_id,
  requested_minor,
  currency,
  status,
  requested_at,
  customer_message
) on public.withdrawal_requests to authenticated;
