-- Keep Zernio business RLS predicates initplan-friendly and index new foreign keys.
drop policy if exists "business owners read zernio profiles" on public.zernio_profiles;
create policy "business owners read zernio profiles" on public.zernio_profiles
  for select to authenticated using (
    exists (
      select 1 from public.businesses b
      where b.id = business_id and b.owner_id = (select auth.uid())
    )
    or (select public.has_role((select auth.uid()), 'admin'))
  );

drop policy if exists "business owners read zernio connections" on public.zernio_connections;
create policy "business owners read zernio connections" on public.zernio_connections
  for select to authenticated using (
    exists (
      select 1 from public.businesses b
      where b.id = business_id and b.owner_id = (select auth.uid())
    )
    or (select public.has_role((select auth.uid()), 'admin'))
  );

drop policy if exists "business owners read zernio accounts" on public.zernio_accounts;
create policy "business owners read zernio accounts" on public.zernio_accounts
  for select to authenticated using (
    exists (
      select 1 from public.businesses b
      where b.id = business_id and b.owner_id = (select auth.uid())
    )
    or (select public.has_role((select auth.uid()), 'admin'))
  );

drop policy if exists "business owners read zernio conversations" on public.zernio_conversations;
create policy "business owners read zernio conversations" on public.zernio_conversations
  for select to authenticated using (
    exists (
      select 1 from public.businesses b
      where b.id = business_id and b.owner_id = (select auth.uid())
    )
    or (select public.has_role((select auth.uid()), 'admin'))
  );

drop policy if exists "business owners read zernio posts" on public.zernio_posts;
create policy "business owners read zernio posts" on public.zernio_posts
  for select to authenticated using (
    exists (
      select 1 from public.businesses b
      where b.id = business_id and b.owner_id = (select auth.uid())
    )
    or (select public.has_role((select auth.uid()), 'admin'))
  );

drop policy if exists "business owners read zernio tracking sites" on public.zernio_tracking_sites;
create policy "business owners read zernio tracking sites" on public.zernio_tracking_sites
  for select to authenticated using (
    exists (
      select 1 from public.businesses b
      where b.id = business_id and b.owner_id = (select auth.uid())
    )
    or (select public.has_role((select auth.uid()), 'admin'))
  );

create index if not exists zernio_connections_profile_idx
  on public.zernio_connections(zernio_profile_id);
create index if not exists zernio_webhook_events_business_idx
  on public.zernio_webhook_events(business_id);
