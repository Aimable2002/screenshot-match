-- Keep provider cost rates and internal commercial controls private.
-- Authenticated customers can read only the operational values required by the UI.
drop policy if exists "anyone reads config" on public.platform_config;
drop policy if exists "authenticated reads safe platform config" on public.platform_config;
create policy "authenticated reads safe platform config"
  on public.platform_config for select to authenticated
  using (true);

revoke select on public.platform_config from anon, authenticated;
grant select (
  currency,
  currency_precision,
  min_deposit_minor,
  min_active_balance_minor,
  payments_enabled,
  business_artifact_max_size_bytes
) on public.platform_config to authenticated;
grant select, update on public.platform_config to service_role;
