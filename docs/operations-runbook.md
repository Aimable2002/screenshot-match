# Kaliza operations and production setup

This runbook separates repository implementation from external account configuration. A feature is not production-ready until its database migration, server credentials, provider connection and live workflow have all been verified.

## Local secrets

1. Copy `.environment.example` to `.environment`.
2. Put local development secrets only in `.environment`.
3. Keep `.environment` out of Git. Never put service-role keys, provider secrets or webhook secrets in source files or chat.
4. The Vite configuration loads `.environment` for local development. Netlify does not read this local file.

## Supabase

Apply migrations in numeric order:

- `db/migrations/0001_core.sql`
- `db/migrations/0002_business_agent_memory.sql`
- `db/migrations/0003_operations_engine.sql`
- `db/migrations/0004_security_hardening.sql`
- `db/migrations/0005_invoker_role_check.sql`
- `db/migrations/0006_video_duration_model_range.sql`
- `db/migrations/0007_video_job_leases.sql`
- `db/migrations/0008_document_processing_limits.sql`
- `db/migrations/0009_ai_usage_metadata.sql`
- `db/migrations/0010_private_challenge_policy.sql`
- `db/migrations/0011_rls_performance_hardening.sql`
- `db/migrations/0012_artifact_size_limit.sql`
- `db/migrations/0013_image_edit_provenance.sql`
- `db/migrations/0014_business_rate_limits.sql`
- `db/migrations/0015_rate_limit_concurrency_leases.sql`
- `db/migrations/0016_agent_task_queued_status.sql`
- `db/migrations/0017_platform_config_column_security.sql`
- `db/migrations/0018_low_balance_campaign_enforcement.sql`
- `db/migrations/0019_wallet_summary_rpc.sql`
- `db/migrations/0020_wallet_summary_admin_access.sql`
- `db/migrations/0021_platform_config_selector_access.sql`
- `db/migrations/0022_wallet_summary_invoker_security.sql`
- `db/migrations/0023_business_onboarding_drafts.sql`
- `db/migrations/0024_business_initial_budget_currency.sql`
- `db/migrations/0025_business_profile_column_security.sql`
- `db/migrations/0026_customer_write_privilege_hardening.sql`
- `db/migrations/0027_customer_read_column_security.sql`
- `db/migrations/0028_wallet_summary_effective_role_guard.sql`
- `db/migrations/0029_withdrawal_action_validation.sql`
- `db/migrations/0030_withdrawal_request_idempotency_fix.sql

The connected project has the baseline objects from `0001_core.sql` (roles, platform configuration, businesses, deposits and immutable ledger), but Supabase migration history begins at `0002`; the baseline migration is not recorded in that history. Do not blindly rerun `0001_core.sql` against this live project because it creates types, tables and triggers without `if not exists`. Its core objects and immutability/auth triggers were checked directly.

Verify that all recorded migrations completed without errors. The migrations create the financial ledger, payment and subscription records, AI credit accounts and reservations, agent task/event tables, business memory and artifact records, notification preferences, phone verification, campaign reconciliation, creative library, storage buckets and RLS policies. Migration 0016 permits the queued agent-task state. Migration 0017 limits customer reads of platform configuration to explicitly safe operational columns; private provider cost rates and commercial controls are available only through the admin server function. Migration 0021 grants the harmless singleton selector column required by customer config queries. Migration 0022 switches the wallet summary RPC to invoker security so the ledger owner/admin RLS policy is enforced directly by Postgres. Migration 0023 stores each authenticated user's unfinished business onboarding profile and current question privately, with row-level ownership checks. Migration 0024 stores the configured currency alongside the optional onboarding budget so historical amounts remain interpretable if platform currency settings change. Migration 0025 limits direct business edits to profile fields, preventing customer sessions from changing marketing status or ownership. Migration 0026 limits artifact registration to file metadata, removes direct withdrawal insertion and routes notification read acknowledgements through the authenticated server function. Migration 0027 restricts customer SELECT privileges to fields used by the product, hiding provider cost, raw provider payloads, internal job IDs and administrator withdrawal notes; customer-facing withdrawal messages are stored separately. Migration 0028 evaluates wallet ownership against the effective database role so role-switched authenticated sessions cannot bypass the business owner/admin check. Migration 0018 blocks new campaign reservations while a business is frozen for low balance. Migration 0019 aggregates wallet totals in Postgres and authorizes the RPC only for the business owner, an admin or the service role; migration 0020 preserves that boundary while allowing direct database-administrator validation. The wallet and campaign safety paths no longer depend on fetching the entire ledger through the API.

In Supabase Auth → URL Configuration, allow the exact production domain and the Netlify deploy-preview domains used for testing. Confirm the email confirmation policy matches the intended signup experience. Enable leaked-password protection under Auth password security settings; the Supabase security advisor currently reports this as the remaining warning.

The browser publishable key is not a secret. The service-role key is a secret and must only be available to server functions.

## Netlify environment variables

Set server variables in Site configuration → Environment variables. Do not add secrets to source control.

Required before any authenticated server workflow:

- `VITE_SUPABASE_URL` (public browser configuration)
- `VITE_SUPABASE_PUBLISHABLE_KEY` (public browser configuration)
- `KALIZA_SUPABASE_URL`
- `KALIZA_SUPABASE_PUBLISHABLE_KEY`
- `KALIZA_SUPABASE_SERVICE_ROLE_KEY`

Provider variables:

- `OPENROUTER_API_KEY`
- `SUPERCLERK_API_KEY` (Kaliza discovers the ready Meta Ads connection and selected ad account/Page from this key; no manually copied IDs are required)
- `BIRD_API_KEY` (region is derived from the key prefix; no workspace ID or base URL is required)
- `BIRD_SMS_ORIGINATOR` (optional approved sender for custom transactional SMS; Bird Verify OTP uses managed senders)
- `FLUTTERWAVE_CLIENT_ID` (v4 OAuth)
- `FLUTTERWAVE_CLIENT_SECRET` (v4 OAuth)
- `FLUTTERWAVE_BASE_URL` (v4 API host)
- `FLUTTERWAVE_WEBHOOK_SECRET`

- `KALIZA_APP_URL`
- `KALIZA_WORKER_SECRET` (a long random secret shared only between the scheduled and background functions)

Feature gates:

- `KALIZA_AGENT_ENABLED=false`
- `KALIZA_AGENT_BILLING_ENFORCED=false`
- `KALIZA_META_EXECUTION_ENABLED=false`
- `KALIZA_PAYMENTS_ENABLED=false`
- `KALIZA_NOTIFICATIONS_ENABLED=false`

Enable a feature only after its provider credentials, database migrations, webhook/signature checks, idempotency and live end-to-end tests have been verified. Both the environment gate and the matching `platform_config` switch must be enabled.

## Provider setup

### OpenRouter

Configure the API key. The agent uses OpenRouter Auto Router for text inference. Image generation uses OpenRouter's image-generation tool. Video generation requires a concrete model because the OpenRouter video endpoint requires a model ID; an administrator selects one global default from the live OpenRouter video-model catalogue. Customers do not select models per task.

### Superclerk / Meta

Configure the central Superclerk connection, central ad account and Page. Keep Meta execution disabled until the central connection, permissions, account currency, campaign creation, pause, reporting and spend reconciliation are tested against a non-production budget.

### Flutterwave

Configure the server secret and webhook verification secret. Register the production webhook endpoint shown by the application. Test checkout, verified webhook, duplicate webhook delivery, top-up settlement, subscription renewal and cancellation before enabling payments.

### Bird

Configure the Bird workspace, API key and SMS originator. Users must verify their phone number with a Bird-delivered OTP before SMS alerts can be sent. In-app notification preferences are stored separately.

## Scheduled maintenance

The Netlify scheduled function `kaliza-maintenance-scheduled` runs every five minutes after a production deploy and invokes the protected `kaliza-maintenance` background function. The background worker reconciles Meta insights/spend, enforces the minimum unreserved advertising balance by pausing eligible campaigns, safely resumes only campaigns paused by the low-balance policy after funds recover, polls OpenRouter video jobs, processes business artifacts, expires old phone-verification challenges and flags agent tasks stuck in processing for administrator review. Owner-paused, optimization-paused, withdrawal-paused and expired campaigns are not automatically resumed. Set `KALIZA_APP_URL` and a long random `KALIZA_WORKER_SECRET` in Netlify. The background endpoint rejects calls without the shared secret.

Scheduled functions are not verified by a branch build alone. After deploying to Netlify, confirm that the scheduled invocation runs and that the integration-health page records the provider results.

## Release checks

Before production enablement:

1. Run `bun run lint`.
2. Run `bun run test`.
3. Run `bun run build`.
4. Apply and verify all Supabase migrations.
5. Test signup, email confirmation, login, recovery and business switching.
6. Run `db/tests/tenant_isolation.sql` in the Supabase SQL editor to verify that two unrelated businesses cannot see each other's conversations, knowledge or uploaded artifact records and that wallet aggregation denies cross-business access.
7. Run `db/tests/withdrawal_lifecycle.sql` to verify withdrawal request replay, ledger freeze idempotency, required reconciliation notes, required payout references, terminal state protection and no automatic marketing restart.
8. Test AI credit reservation, insufficient balance, settlement, failure release and replay/idempotency.
9. Test Flutterwave checkout and verified webhook replay.
10. Test Meta campaign launch, pause, delayed spend reconciliation and withdrawal freeze.
11. Test Bird phone verification and preference-aware notifications.
12. Test image generation, asynchronous video completion and creative-library access.
13. Confirm no feature gate is enabled while its required external configuration or migration is missing.

A green local build does not prove provider credentials, Supabase migrations, Netlify schedules or live external workflows are working.
