# Render environment configuration

Kaliza runs as a Node.js web service on Render. The repository's `render.yaml` defines the web service and five-minute external maintenance scheduler. Add the credentials requested by the Blueprint in the Render Dashboard.

Do not configure feature switches, service enable/disable booleans, pricing, operational limits, or business settings as environment variables. Those values belong in the Admin-managed Supabase `platform_config` record or their corresponding Admin-managed tables.

## Supabase

- `VITE_SUPABASE_URL` — public browser project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — public browser publishable key
- `KALIZA_SUPABASE_URL` — server project URL
- `KALIZA_SUPABASE_PUBLISHABLE_KEY` — server-side access-token verification
- `KALIZA_SUPABASE_SERVICE_ROLE_KEY` — server-only privileged database access

## AI and internal operations

- `OPENROUTER_API_KEY` — server-only OpenRouter key
- `KALIZA_APP_URL` — canonical deployed application URL, used by internal task dispatch and provider callback URLs
- `KALIZA_WORKER_SECRET` — long random secret protecting internal agent-task and maintenance endpoints and encrypting stored Zernio webhook credentials

Set the same `KALIZA_WORKER_SECRET` on the Render web service and the Render external maintenance scheduler. The application URL is read from Render's `RENDER_EXTERNAL_URL` when not explicitly configured.

## Flutterwave

- `FLUTTERWAVE_CLIENT_ID` — OAuth client ID for v4 API access
- `FLUTTERWAVE_CLIENT_SECRET` — OAuth client secret for v4 API access
- `FLUTTERWAVE_BASE_URL` — v4 sandbox or production API host
- `FLUTTERWAVE_WEBHOOK_SECRET` — webhook signature verification secret

Subscriptions renew manually through a new v4 payment. Kaliza does not use the v3 Card on File flow.

## Zernio

- `ZERNIO_API_KEY` — server-only workspace API key used for social publishing and connected profile operations.

## Important

- Copy `.environment.example` to `.environment` for local development. The actual `.environment` file is ignored by Git.
- Never prefix secrets with `VITE_`; Vite variables are exposed to browser bundles.
- Service-role, OpenRouter, Flutterwave, Zernio and worker secrets must remain server-only.
- Set the production webhook URLs to `/api/webhooks/flutterwave` and `/api/webhooks/zernio` on the production domain.
- Supabase Auth must allow the production domain and any preview URLs used for signup testing.
- Check `/health` after deployment. The external maintenance scheduler runs every five minutes and reports non-2xx responses as failed runs.
