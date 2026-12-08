-- Invoker-scoped role checks avoid exposing a SECURITY DEFINER RPC.
-- The user_roles RLS policy restricts the lookup to the current authenticated user.
alter function public.has_role(uuid, public.app_role) security invoker;
alter function public.has_role(uuid, public.app_role) set search_path = public;
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql stable
security invoker
set search_path = public
as $$
  select _user_id = (select auth.uid())
     and exists (
       select 1 from public.user_roles
       where user_id = (select auth.uid()) and role = _role
     )
$$;
