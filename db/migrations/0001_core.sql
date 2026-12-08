-- Kaliza core schema: roles, platform config, businesses, deposits, immutable ledger.
create type public.app_role as enum ('user', 'admin');

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  unique (user_id, role)
);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
create policy "read own roles" on public.user_roles for select to authenticated using (user_id = auth.uid());

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

-- Every new account gets the "user" role.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_roles (user_id, role) values (new.id, 'user') on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
insert into public.user_roles (user_id, role) select id, 'user' from auth.users on conflict do nothing;

-- Commercial policy, editable by admins (single row).
create table public.platform_config (
  id boolean primary key default true check (id),
  currency text not null default 'USD',
  marketing_fee_rate numeric(6,5) not null default 0.02 check (marketing_fee_rate >= 0 and marketing_fee_rate < 1),
  min_deposit_minor bigint not null default 1000 check (min_deposit_minor > 0),
  min_active_balance_minor bigint not null default 1000 check (min_active_balance_minor >= 0),
  updated_at timestamptz not null default now()
);
grant select on public.platform_config to authenticated, anon;
grant all on public.platform_config to service_role;
alter table public.platform_config enable row level security;
create policy "anyone reads config" on public.platform_config for select to authenticated, anon using (true);
create policy "admins update config" on public.platform_config for update to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
insert into public.platform_config default values;

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null check (char_length(name) between 1 and 120),
  business_type text,
  description text,
  location text,
  website text,
  products text,
  pricing text,
  target_customers text,
  goals text,
  challenges text,
  brand_preferences text,
  initial_budget_minor bigint check (initial_budget_minor is null or initial_budget_minor >= 0),
  marketing_status text not null default 'not_started',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update on public.businesses to authenticated;
grant all on public.businesses to service_role;
alter table public.businesses enable row level security;
create policy "owner reads" on public.businesses for select to authenticated using (owner_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
create policy "owner creates" on public.businesses for insert to authenticated with check (owner_id = auth.uid());
create policy "owner updates" on public.businesses for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Deposits: written only by the server after payment verification.
create table public.deposits (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  user_id uuid not null references auth.users(id),
  tx_ref text not null unique,
  provider_ref text unique,
  currency text not null,
  gross_minor bigint not null check (gross_minor > 0),
  fee_rate numeric(6,5),
  fee_minor bigint,
  net_minor bigint,
  status text not null default 'pending' check (status in ('pending','succeeded','failed')),
  created_at timestamptz not null default now(),
  verified_at timestamptz
);
grant select on public.deposits to authenticated;
grant all on public.deposits to service_role;
alter table public.deposits enable row level security;
create policy "owner reads deposits" on public.deposits for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid()) or public.has_role(auth.uid(), 'admin'));

-- Immutable ledger: insert-only, corrections via compensating entries.
create type public.ledger_type as enum ('deposit_gross','marketing_fee','net_allocation','reservation','reservation_release','ad_spend','withdrawal_freeze','withdrawal_paid','adjustment');
create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  entry_type public.ledger_type not null,
  amount_minor bigint not null,
  currency text not null,
  fee_rate numeric(6,5),
  deposit_id uuid references public.deposits(id),
  idempotency_key text not null unique,
  note text,
  created_at timestamptz not null default now()
);
grant select on public.ledger_entries to authenticated;
grant select, insert on public.ledger_entries to service_role;
alter table public.ledger_entries enable row level security;
create policy "owner reads ledger" on public.ledger_entries for select to authenticated
  using (exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid()) or public.has_role(auth.uid(), 'admin'));
create or replace function public.ledger_immutable() returns trigger language plpgsql as $$
begin raise exception 'ledger entries are immutable'; end $$;
create trigger ledger_no_update before update or delete on public.ledger_entries
  for each row execute function public.ledger_immutable();
