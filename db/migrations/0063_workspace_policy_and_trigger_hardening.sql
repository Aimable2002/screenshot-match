-- Keep workspace-item link validation invoker-scoped; the owner RLS policy
-- already restricts who can change owner_id or linked_business_id.
create or replace function public.validate_workspace_item_business_link()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.linked_business_id is not null and not exists (
    select 1 from public.businesses b
    where b.id = new.linked_business_id and b.owner_id = new.owner_id
  ) then
    raise exception 'The linked business must belong to the workspace item owner.';
  end if;
  new.updated_at = now();
  return new;
end;
$$;
revoke all on function public.validate_workspace_item_business_link() from public, anon;
grant execute on function public.validate_workspace_item_business_link() to authenticated, service_role;

-- Combine independent-workspace access into the existing business-owner policies
-- to avoid permissive-policy overlap while preserving the same tenant boundary.
drop policy if exists "users read own workspace conversations" on public.business_conversations;
drop policy if exists "business owners read their conversations" on public.business_conversations;
create policy "business owners read their conversations"
  on public.business_conversations for select to authenticated
  using (
    (business_id is null and user_id = (select auth.uid()))
    or exists (
      select 1 from public.businesses b
      where b.id = business_conversations.business_id and b.owner_id = (select auth.uid())
    )
  );

drop policy if exists "users read own workspace messages" on public.business_messages;
drop policy if exists "business owners read their messages" on public.business_messages;
create policy "business owners read their messages"
  on public.business_messages for select to authenticated
  using (
    (business_id is null and user_id = (select auth.uid()))
    or exists (
      select 1 from public.businesses b
      where b.id = business_messages.business_id and b.owner_id = (select auth.uid())
    )
  );

drop policy if exists "users read own workspace tasks" on public.agent_tasks;
drop policy if exists "authenticated_read_all" on public.agent_tasks;
create policy "authenticated_read_all"
  on public.agent_tasks for select to authenticated
  using (
    has_role((select auth.uid()), 'admin'::app_role)
    or exists (
      select 1 from public.businesses b
      where b.id = agent_tasks.business_id and b.owner_id = (select auth.uid())
    )
    or (business_id is null and user_id = (select auth.uid()))
  );
