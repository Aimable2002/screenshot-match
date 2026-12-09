-- Customer review lifecycle for AI campaign monitoring.
alter table public.campaign_monitoring_runs
  drop constraint if exists campaign_monitoring_runs_approval_status_check;
alter table public.campaign_monitoring_runs
  add constraint campaign_monitoring_runs_approval_status_check
  check (approval_status in ('not_required','pending','approved','rejected'));

alter table public.campaign_monitoring_runs
  add column if not exists reviewed_by uuid references auth.users(id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists execution_started_at timestamptz,
  add column if not exists execution_error text;

create index if not exists campaign_monitoring_pending_review_idx
  on public.campaign_monitoring_runs (business_id, created_at desc)
  where approval_status = 'pending';

comment on column public.campaign_monitoring_runs.reviewed_by is
  'Authenticated business owner who approved or rejected the exact proposed action.';
comment on column public.campaign_monitoring_runs.execution_error is
  'Execution/reconciliation error after an owner-approved action. Never silently retried.';
