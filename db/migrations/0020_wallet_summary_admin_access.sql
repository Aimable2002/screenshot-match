-- Permit direct database-administrator validation while keeping API callers owner/admin scoped.
create or replace function public.kaliza_get_wallet_summary(p_business_id uuid)
returns table(
  gross_minor bigint,
  fees_minor bigint,
  net_minor bigint,
  reserved_minor bigint,
  spend_minor bigint,
  frozen_minor bigint,
  remaining_minor bigint
)
language plpgsql
security definer
set search_path=public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if p_business_id is null then
    raise exception 'business is required';
  end if;
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role'
    and session_user <> 'postgres' then
    if v_user_id is null
      or (
        not exists(select 1 from public.businesses where id=p_business_id and owner_id=v_user_id)
        and not public.has_role(v_user_id,'admin')
      ) then
      raise exception 'business access denied';
    end if;
  end if;

  return query
  with totals as (
    select
      coalesce(sum(amount_minor) filter (where entry_type='deposit_gross'),0)::bigint as gross_minor,
      coalesce(sum(amount_minor) filter (where entry_type='marketing_fee'),0)::bigint as fees_minor,
      coalesce(sum(amount_minor) filter (where entry_type in ('net_allocation','adjustment')),0)::bigint as net_minor,
      (
        coalesce(sum(amount_minor) filter (where entry_type='reservation'),0)
        - coalesce(sum(amount_minor) filter (where entry_type='reservation_release'),0)
      )::bigint as reserved_minor,
      coalesce(sum(amount_minor) filter (where entry_type='ad_spend'),0)::bigint as spend_minor,
      (
        coalesce(sum(amount_minor) filter (where entry_type='withdrawal_freeze'),0)
        + coalesce(sum(amount_minor) filter (where entry_type='withdrawal_paid'),0)
      )::bigint as frozen_minor
    from public.ledger_entries
    where business_id=p_business_id
  )
  select
    totals.gross_minor,
    totals.fees_minor,
    totals.net_minor,
    totals.reserved_minor,
    totals.spend_minor,
    totals.frozen_minor,
    (totals.net_minor - totals.reserved_minor - totals.spend_minor - totals.frozen_minor)::bigint
  from totals;
end;
$$;

revoke all on function public.kaliza_get_wallet_summary(uuid) from public,anon;
grant execute on function public.kaliza_get_wallet_summary(uuid) to authenticated,service_role;
