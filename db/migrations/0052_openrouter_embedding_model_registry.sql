-- Provider-owned embedding profile: OpenRouter selects the catalogue model;
-- Kaliza pins one compatible model so vectors remain comparable.
create table if not exists public.platform_provider_profiles (
  provider text not null,
  capability text not null,
  active_model text,
  dimensions integer not null,
  catalog_checked_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (provider, capability),
  constraint platform_provider_profiles_dimensions_positive check (dimensions > 0)
);

alter table public.platform_provider_profiles enable row level security;
revoke all on table public.platform_provider_profiles from anon, authenticated;
grant all on table public.platform_provider_profiles to service_role;

insert into public.platform_provider_profiles (
  provider,
  capability,
  active_model,
  dimensions
)
select
  'openrouter',
  'embeddings',
  ai_embedding_model,
  1536
from public.platform_config
where id = true
  and nullif(trim(ai_embedding_model), '') is not null
on conflict (provider, capability) do nothing;

alter table public.platform_config
  drop column if exists ai_embedding_model;

comment on table public.platform_provider_profiles is
  'Server-managed provider capability profiles. Active embedding model is pinned to preserve vector-space compatibility.';
comment on column public.platform_provider_profiles.active_model is
  'OpenRouter catalogue model selected by Kaliza, never configured by administrators.';
