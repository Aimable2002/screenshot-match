-- Zernio API v2: per-business profiles, connected accounts and durable webhook ingestion.
create table if not exists public.zernio_profiles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  provider_profile_id text not null unique,
  external_id text not null unique,
  profile_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.zernio_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  zernio_profile_id uuid not null references public.zernio_profiles(id) on delete cascade,
  provider_connection_id text not null unique,
  platform text not null,
  status text not null default 'pending',
  auth_url text,
  account_ids text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.zernio_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider_profile_id text not null,
  provider_account_id text not null unique,
  platform text not null,
  username text,
  display_name text,
  status text not null default 'connected',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.zernio_conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider_conversation_id text not null unique,
  provider_account_id text,
  platform text not null,
  participant_name text,
  last_message text,
  last_message_at timestamptz,
  status text not null default 'active',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.zernio_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  event_type text not null,
  business_id uuid references public.businesses(id) on delete set null,
  payload jsonb not null,
  processing_status text not null default 'received'
    check (processing_status in ('received','processing','processed','failed')),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error_message text
);

create index if not exists zernio_connections_business_idx on public.zernio_connections(business_id, status);
create index if not exists zernio_accounts_business_idx on public.zernio_accounts(business_id, platform);
create index if not exists zernio_conversations_business_idx on public.zernio_conversations(business_id, last_message_at desc);
create index if not exists zernio_webhook_events_status_idx on public.zernio_webhook_events(processing_status, received_at);

alter table public.zernio_profiles enable row level security;
alter table public.zernio_connections enable row level security;
alter table public.zernio_accounts enable row level security;
alter table public.zernio_conversations enable row level security;
alter table public.zernio_webhook_events enable row level security;

create policy "business owners read zernio profiles" on public.zernio_profiles
  for select to authenticated using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid())
    or public.has_role(auth.uid(), 'admin')
  );
create policy "business owners read zernio connections" on public.zernio_connections
  for select to authenticated using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid())
    or public.has_role(auth.uid(), 'admin')
  );
create policy "business owners read zernio accounts" on public.zernio_accounts
  for select to authenticated using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid())
    or public.has_role(auth.uid(), 'admin')
  );
create policy "business owners read zernio conversations" on public.zernio_conversations
  for select to authenticated using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid())
    or public.has_role(auth.uid(), 'admin')
  );

grant select on public.zernio_profiles, public.zernio_connections, public.zernio_accounts, public.zernio_conversations to authenticated;
grant all on public.zernio_profiles, public.zernio_connections, public.zernio_accounts, public.zernio_conversations, public.zernio_webhook_events to service_role;

-- API v2 generates its own Standard Webhooks signing secret. Store it encrypted,
-- accessible only to the server role, instead of requiring a user-supplied secret.
create table if not exists public.zernio_webhook_credentials (
  webhook_id text primary key,
  encrypted_secret text not null,
  updated_at timestamptz not null default now()
);
alter table public.zernio_webhook_credentials enable row level security;
grant all on public.zernio_webhook_credentials to service_role;

-- Central Kaliza-owned sender/profile settings used before a customer has a business profile.
alter table public.platform_config
  add column if not exists zernio_system_profile_id text,
  add column if not exists zernio_system_sms_account_id text,
  add column if not exists zernio_system_meta_ad_account_id text,
  add column if not exists zernio_system_facebook_page_id text;

comment on column public.platform_config.zernio_system_sms_account_id is
  'Admin-selected Zernio phone-number or SMS sender account used for platform-level messages such as account phone verification.';
comment on column public.platform_config.zernio_system_meta_ad_account_id is
  'Admin-selected Zernio Meta ad-account ID for the Kaliza-managed central advertising workflow.';
comment on column public.platform_config.zernio_system_facebook_page_id is
  'Admin-selected Facebook Page ID used by Kaliza-managed Meta advertising.';

alter table public.zernio_webhook_credentials
  add column if not exists webhook_url text;

create table if not exists public.zernio_posts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider_post_id text not null unique,
  content text not null,
  platforms jsonb not null default '[]'::jsonb,
  status text not null default 'submitted',
  scheduled_at timestamptz,
  published_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists zernio_posts_business_idx on public.zernio_posts(business_id, created_at desc);
alter table public.zernio_posts enable row level security;
create policy "business owners read zernio posts" on public.zernio_posts
  for select to authenticated using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid())
    or public.has_role(auth.uid(), 'admin')
  );
grant select on public.zernio_posts to authenticated;
grant all on public.zernio_posts to service_role;

alter table public.platform_config
  add column if not exists zernio_system_facebook_connection_id text,
  add column if not exists zernio_system_metaads_connection_id text;

create table if not exists public.zernio_tracking_sites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider_site_id text not null unique,
  destination_ids jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists zernio_tracking_sites_business_idx on public.zernio_tracking_sites(business_id);
alter table public.zernio_tracking_sites enable row level security;
create policy "business owners read zernio tracking sites" on public.zernio_tracking_sites
  for select to authenticated using (
    exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = auth.uid())
    or public.has_role(auth.uid(), 'admin')
  );
grant select on public.zernio_tracking_sites to authenticated;
grant all on public.zernio_tracking_sites to service_role;
