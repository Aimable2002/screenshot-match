-- Evaluate auth context once per statement and consolidate duplicate authenticated read policies.
do $$
declare p record; q text; c text; statement text;
begin
  for p in
    select schemaname,tablename,policyname,qual,with_check
    from pg_policies
    where schemaname='public'
      and (coalesce(qual,'') ~* 'auth\.uid\(\)' or coalesce(with_check,'') ~* 'auth\.uid\(\)')
  loop
    q:=p.qual;
    c:=p.with_check;
    if q is not null then
      q:=regexp_replace(q,'\(\s*SELECT\s+auth\.uid\(\)(\s+AS\s+uid)?\s*\)','__KALIZA_AUTH_UID__','gi');
      q:=regexp_replace(q,'auth\.uid\(\)','(select auth.uid())','gi');
      q:=replace(q,'__KALIZA_AUTH_UID__','(select auth.uid())');
    end if;
    if c is not null then
      c:=regexp_replace(c,'\(\s*SELECT\s+auth\.uid\(\)(\s+AS\s+uid)?\s*\)','__KALIZA_AUTH_UID__','gi');
      c:=regexp_replace(c,'auth\.uid\(\)','(select auth.uid())','gi');
      c:=replace(c,'__KALIZA_AUTH_UID__','(select auth.uid())');
    end if;
    statement:=format('alter policy %I on %I.%I',p.policyname,p.schemaname,p.tablename);
    if q is not null then statement:=statement||format(' using (%s)',q); end if;
    if c is not null then statement:=statement||format(' with check (%s)',c); end if;
    execute statement;
  end loop;
end $$;

-- Replace separate owner/admin SELECT policies with one equivalent OR policy.
do $$
declare t record; p record; combined text;
begin
  for t in
    select tablename
    from pg_policies
    where schemaname='public' and cmd='SELECT'
      and roles @> array['authenticated'::name]
      and tablename not in ('ai_credit_packages','subscription_plans')
    group by tablename
    having count(*)>1
  loop
    select string_agg('('||qual||')',' OR ' order by policyname)
      into combined
    from pg_policies
    where schemaname='public' and tablename=t.tablename and cmd='SELECT'
      and roles @> array['authenticated'::name];
    for p in
      select policyname from pg_policies
      where schemaname='public' and tablename=t.tablename and cmd='SELECT'
        and roles @> array['authenticated'::name]
    loop
      execute format('drop policy %I on public.%I',p.policyname,t.tablename);
    end loop;
    execute format('create policy %I on public.%I for select to authenticated using (%s)',
      'authenticated_read_all',t.tablename,combined);
  end loop;
end $$;

-- Plans and credit packages have public active reads plus admin management.
-- Split management by command so authenticated SELECT has exactly one policy.
drop policy if exists "admins manage credit packages" on public.ai_credit_packages;
drop policy if exists "public reads active credit packages" on public.ai_credit_packages;
create policy "anon reads active credit packages" on public.ai_credit_packages
  for select to anon using (active);
create policy "authenticated reads credit packages" on public.ai_credit_packages
  for select to authenticated using (active or public.has_role((select auth.uid()),'admin'));
create policy "admins insert credit packages" on public.ai_credit_packages
  for insert to authenticated with check (public.has_role((select auth.uid()),'admin'));
create policy "admins update credit packages" on public.ai_credit_packages
  for update to authenticated using (public.has_role((select auth.uid()),'admin'))
  with check (public.has_role((select auth.uid()),'admin'));
create policy "admins delete credit packages" on public.ai_credit_packages
  for delete to authenticated using (public.has_role((select auth.uid()),'admin'));

drop policy if exists "admins manage plans" on public.subscription_plans;
drop policy if exists "public reads active plans" on public.subscription_plans;
create policy "anon reads active plans" on public.subscription_plans
  for select to anon using (active);
create policy "authenticated reads plans" on public.subscription_plans
  for select to authenticated using (active or public.has_role((select auth.uid()),'admin'));
create policy "admins insert plans" on public.subscription_plans
  for insert to authenticated with check (public.has_role((select auth.uid()),'admin'));
create policy "admins update plans" on public.subscription_plans
  for update to authenticated using (public.has_role((select auth.uid()),'admin'))
  with check (public.has_role((select auth.uid()),'admin'));
create policy "admins delete plans" on public.subscription_plans
  for delete to authenticated using (public.has_role((select auth.uid()),'admin'));
