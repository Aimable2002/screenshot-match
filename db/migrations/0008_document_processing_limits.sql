-- Administrator-configurable document extraction and semantic indexing limits.
alter table public.platform_config
  add column if not exists business_artifact_max_text_chars integer not null default 60000,
  add column if not exists business_artifact_embedding_max_chars integer not null default 12000;

alter table public.platform_config
  drop constraint if exists platform_config_business_artifact_max_text_chars_check,
  drop constraint if exists platform_config_business_artifact_embedding_max_chars_check;

alter table public.platform_config
  add constraint platform_config_business_artifact_max_text_chars_check
    check (business_artifact_max_text_chars between 1000 and 250000),
  add constraint platform_config_business_artifact_embedding_max_chars_check
    check (business_artifact_embedding_max_chars between 1000 and 50000);
