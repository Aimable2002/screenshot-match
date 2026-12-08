alter table public.platform_config
  drop constraint if exists platform_config_business_artifact_max_size_bytes_check;
alter table public.platform_config
  add constraint platform_config_business_artifact_max_size_bytes_check
  check (business_artifact_max_size_bytes between 1048576 and 20971520);
