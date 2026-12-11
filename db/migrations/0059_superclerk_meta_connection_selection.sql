alter table public.platform_config
  add column if not exists superclerk_meta_connection_id text;

comment on column public.platform_config.superclerk_meta_connection_id is
  'Administrator-selected central ready Meta Ads connection in Superclerk. Null permits automatic use only when exactly one ready connection exists.';
