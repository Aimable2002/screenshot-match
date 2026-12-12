# Kaliza operations and production setup

This runbook separates repository implementation from external account configuration. A feature is production-ready only after its database migration, server credentials, provider connection and live workflow have been verified.

## Local secrets

1. Copy `.environment.example` to `.environment`.
2. Put local development credentials in `.environment`.
3. Keep `.environment` out of Git. Never put service-role keys, provider secrets or webhook secrets in source files or chat.
4. Vite loads `.environment` for local development. Render receives production credentials through the Render Dashboard.

## Supabase

The existing Supabase project is the database, authentication and storage backend. Do not blindly replay migrations against the live project. Apply only unapplied migrations after checking the migration history and review their effects before applying them.

The migrations cover the financial ledger, payments and subscriptions, AI credit accounts and reservations, agent task/event tables, business memory and artifacts, notifications, phone verification, campaign reconciliation, creative library, storage buckets and RLS policies.

In Supabase Auth URL Configuration, allow the exact production domain and the callback/redirect URLs used by the application. Confirm the email confirmation policy matches the intended signup experience. Enable leaked-password protection under Auth password security settings.

The browser publishable key is not a secret. The service-role key must only be available to server code.

## Render services

The repository Blueprint `render.yaml` defines:

- `kaliza-web`: Node.js web service running the TanStack Start/Nitro application.
- `kaliza-maintenance`: optional external scheduler (not included in Render Free) running every five minutes.

Build command: `npm install && npm run build`

Start command: `npm start`

Health check: `/health`

The Render Nitro preset is `render-com`. The app binds to `0.0.0.0` and uses Render's `PORT`.

Set the same long random `KALIZA_WORKER_SECRET` on the web service and external maintenance scheduler. Set `KALIZA_APP_URL` to the public application URL on the web service. Do not commit secret values.

The web service dispatches queued agent tasks to the protected `/api/internal/agent-task` endpoint. The external maintenance scheduler calls the protected `/api/internal/maintenance` endpoint. These endpoints reject requests without the shared secret.

After deployment, confirm `/health` returns HTTP 200 and confirm the web service health check passes.

## Render environment variables

Required application credentials:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `KALIZA_SUPABASE_URL`
- `KALIZA_SUPABASE_PUBLISHABLE_KEY`
- `KALIZA_SUPABASE_SERVICE_ROLE_KEY`
- `OPENROUTER_API_KEY`
- `ZERNIO_API_KEY`
- `FLUTTERWAVE_CLIENT_ID`
- `FLUTTERWAVE_CLIENT_SECRET`
- `FLUTTERWAVE_BASE_URL`
- `FLUTTERWAVE_WEBHOOK_SECRET`
- `KALIZA_APP_URL`
- `KALIZA_WORKER_SECRET`

Never prefix secrets with `VITE_`; Vite variables are exposed to browser bundles.

Operational feature switches, service enable/disable flags, pricing and limits are not environment variables. They are managed through the Admin interface and Supabase configuration tables.

## Provider setup

### OpenRouter

Configure the API key. Text inference uses OpenRouter Auto Router. Image and video generation use the provider/model configuration managed by Kaliza.

### Zernio

Configure the server-side workspace API key and connect the required social profiles through the application. Zernio handles social publishing, connected profile operations and the supported messaging/telephony integrations.

### Flutterwave

Configure the v4 OAuth credentials, API base URL and webhook verification secret. Set the production webhook destination to `https://YOUR-DOMAIN/api/webhooks/flutterwave`. Test card and mobile-money checkout, verified webhook delivery, duplicate webhook delivery, top-up settlement and subscription renewal/cancellation before enabling live payment operations.

### Webhooks

Set the Zernio production webhook destination to `https://YOUR-DOMAIN/api/webhooks/zernio`. Verify the webhook signing secret and event delivery. Webhook handlers persist events; the maintenance job processes durable events.

## Scheduled maintenance

The optional external scheduler (not included in Render Free) invokes the protected maintenance endpoint every five minutes. Maintenance includes Zernio webhook processing and reconciliation, subscription expiry handling, provider health checks, Meta campaign insight synchronization and optimization policies, low advertising balance enforcement, campaign monitoring, proactive business checkups, stale task/artifact reconciliation and cleanup.

The scheduled job does not bypass Admin-managed operational permissions. Campaign execution and other actions remain governed by the corresponding database policies and owner approvals.

## Release checks

Before switching production traffic:

1. Run `npm run build`, `npm test` and the CI Render server smoke test.
2. Apply and verify all unapplied Supabase migrations.
3. Test signup, email confirmation, login, recovery and business switching.
4. Run tenant-isolation and withdrawal-lifecycle SQL tests.
5. Test AI credit reservation, insufficient balance, settlement, failure release and replay/idempotency.
6. Test Flutterwave card and mobile-money checkout and verified webhook replay.
7. Test Zernio account connection, publishing, webhook delivery and event reconciliation.
8. Test Meta campaign launch, pause, delayed spend reconciliation and withdrawal freeze with an approved non-production budget.
9. Test image generation, asynchronous video completion and creative-library access.
10. Confirm Admin-managed feature permissions and operational settings are correct.
11. Confirm Render health checks and the five-minute external maintenance scheduler are healthy.

A green build does not prove provider credentials, Supabase migrations, Render schedules or live external workflows are working. Verify each production integration separately.
