-- Business-scoped agent conversations and durable message history.
-- Apply through the project's Supabase database workflow before enabling inference.

create table if not exists public.business_conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation' check (char_length(title) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists business_conversations_business_updated_idx
  on public.business_conversations (business_id, updated_at desc);

create table if not exists public.business_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.business_conversations(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 12000),
  provider_model text,
  provider_request_id text,
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  provider_cost_usd numeric(18,10) check (provider_cost_usd is null or provider_cost_usd >= 0),
  created_at timestamptz not null default now()
);
create index if not exists business_messages_conversation_created_idx
  on public.business_messages (conversation_id, created_at);
create index if not exists business_messages_business_created_idx
  on public.business_messages (business_id, created_at desc);

alter table public.business_conversations enable row level security;
alter table public.business_messages enable row level security;

grant select on public.business_conversations to authenticated;
grant select on public.business_messages to authenticated;
grant all on public.business_conversations to service_role;
grant all on public.business_messages to service_role;

create policy "business owners read their conversations"
  on public.business_conversations for select to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = auth.uid()
  ));
create policy "business owners read their messages"
  on public.business_messages for select to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.id = business_id and b.owner_id = auth.uid()
  ));

-- The server role is the only writer. Client-side inserts/updates/deletes are not granted.
