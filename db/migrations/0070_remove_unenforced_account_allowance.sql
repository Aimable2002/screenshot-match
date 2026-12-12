-- Remove a display-only connected-account allowance that is not enforced by the current central Meta connection architecture.
update public.subscription_plans
set entitlements = coalesce(entitlements, '{}'::jsonb) - 'connected_account_allowance', updated_at = now()
where entitlements ? 'connected_account_allowance';
