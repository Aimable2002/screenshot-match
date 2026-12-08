-- Kaliza security hardening for the existing core schema.
-- Keep the role helper usable by RLS, but never allow it to inspect another user's roles.
alter function public.has_role(uuid, public.app_role) set search_path = public;
revoke all on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;

-- Trigger-only functions must never be exposed as RPC endpoints.
alter function public.handle_new_user() set search_path = public;
revoke all on function public.handle_new_user() from public, anon, authenticated;
alter function public.ledger_immutable() set search_path = public;
revoke all on function public.ledger_immutable() from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

-- Avoid per-row auth context evaluation in core RLS policies.
alter policy "read own roles" on public.user_roles
  using (user_id = (select auth.uid()));
alter policy "owner reads" on public.businesses
  using (owner_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));
alter policy "owner creates" on public.businesses
  with check (owner_id = (select auth.uid()));
alter policy "owner updates" on public.businesses
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
alter policy "owner reads deposits" on public.deposits
  using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()))
    or public.has_role((select auth.uid()), 'admin')
  );
alter policy "owner reads ledger" on public.ledger_entries
  using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()))
    or public.has_role((select auth.uid()), 'admin')
  );

-- Keep all privileged operational RPCs service-role only.
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'kaliza_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn.signature);
    execute format('grant execute on function %s to service_role', fn.signature);
  end loop;
end $$;
