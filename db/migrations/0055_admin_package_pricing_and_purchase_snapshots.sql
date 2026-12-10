-- Version editable service plans and snapshot terms at checkout time.
alter table public.subscription_plans
  add column if not exists image_commitment_min integer,
  add column if not exists image_commitment_max integer,
  add column if not exists video_commitment_min integer,
  add column if not exists video_commitment_max integer,
  add column if not exists pricing_version integer not null default 1;

alter table public.subscription_plans
  drop constraint if exists subscription_plans_image_commitment_check,
  drop constraint if exists subscription_plans_video_commitment_check;

alter table public.subscription_plans
  add constraint subscription_plans_image_commitment_check
    check (
      (image_commitment_min is null or image_commitment_min >= 0)
      and (image_commitment_max is null or image_commitment_max >= 0)
      and (image_commitment_min is null or image_commitment_max is null or image_commitment_max >= image_commitment_min)
    ),
  add constraint subscription_plans_video_commitment_check
    check (
      (video_commitment_min is null or video_commitment_min >= 0)
      and (video_commitment_max is null or video_commitment_max >= 0)
      and (video_commitment_min is null or video_commitment_max is null or video_commitment_max >= video_commitment_min)
    );

alter table public.payment_intents
  add column if not exists billing_period_snapshot text;

alter table public.payment_intents
  drop constraint if exists payment_intents_billing_period_snapshot_check;

alter table public.payment_intents
  add constraint payment_intents_billing_period_snapshot_check
    check (billing_period_snapshot is null or billing_period_snapshot in ('monthly','yearly'));

create index if not exists subscription_plans_active_sort_idx
  on public.subscription_plans (active, sort_order);
