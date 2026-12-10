-- Compatibility record for the already-applied service_role_workspace_item_access
-- migration name in the connected Supabase project's migration history.
grant select, insert, update, delete on public.workspace_items to service_role;
