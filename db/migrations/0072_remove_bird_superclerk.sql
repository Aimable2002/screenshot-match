-- Remove provider-specific Superclerk configuration after the Zernio v2 migration.
alter table public.platform_config
  drop column if exists superclerk_meta_connection_id,
  drop column if exists superclerk_facebook_page_connection_id;

