-- Keep the platform duration guard broad; live OpenRouter model capabilities enforce the real supported values.
alter table public.platform_config
  drop constraint if exists platform_config_video_default_duration_seconds_check;

alter table public.platform_config
  add constraint platform_config_video_default_duration_seconds_check
  check (video_default_duration_seconds between 1 and 300);


-- Scheduled Meta reporting frequency is configurable and throttled independently of the maintenance worker.
alter table public.platform_config add column if not exists meta_sync_interval_minutes integer not null default 15;
alter table public.platform_config drop constraint if exists platform_config_meta_sync_interval_minutes_check;
alter table public.platform_config add constraint platform_config_meta_sync_interval_minutes_check check (meta_sync_interval_minutes between 5 and 1440);

