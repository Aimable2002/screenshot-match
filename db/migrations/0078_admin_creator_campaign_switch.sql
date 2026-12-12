alter table public.platform_config
  add column if not exists creator_campaigns_enabled boolean not null default false;

comment on column public.platform_config.creator_campaigns_enabled is
  'Admin-managed master switch for creator campaign workflows. Never configure through environment variables.';
