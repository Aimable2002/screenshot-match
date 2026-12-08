-- This table contains transient verification challenges and is intentionally server-only.
-- The explicit service_role policy documents that no browser role may access it.
drop policy if exists "service role manages verification challenges" on public.phone_verification_challenges;
create policy "service role manages verification challenges"
  on public.phone_verification_challenges
  for all to service_role
  using (true)
  with check (true);
