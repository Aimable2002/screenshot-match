-- Keep provider-processing metadata and withdrawal lifecycle transitions server-owned.
revoke insert on public.business_artifacts from authenticated;
grant insert (
  business_id,
  uploaded_by,
  storage_path,
  file_name,
  mime_type,
  byte_size
) on public.business_artifacts to authenticated;

revoke insert on public.withdrawal_requests from authenticated;
drop policy if exists "owners request withdrawals" on public.withdrawal_requests;

-- Notification reads are acknowledged through an authenticated server function.
revoke update on public.notifications from authenticated;
drop policy if exists "users mark own notifications read" on public.notifications;
