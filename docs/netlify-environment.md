# Netlify environment configuration

The repository reads local variables from `.environment` during local development/builds. Netlify does not upload that file; add credential and deployment-secret variables under **Site configuration → Environment variables** for production and each deploy context.

Do not configure feature switches, service enable/disable booleans, pricing, operational limits, or other business settings in Netlify. Those values belong in the admin-managed Supabase `platform_config` record or their corresponding admin-managed tables.

## Supabase

- `VITE_SUPABASE_URL` — public browser project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — public browser publishable key
- `KALIZA_SUPABASE_URL` — server project URL
- `KALIZA_SUPABASE_PUBLISHABLE_KEY` — server-side access-token verification
- `KALIZA_SUPABASE_SERVICE_ROLE_KEY` — server-only privileged database access

## AI and background workers

- `OPENROUTER_API_KEY` — server-only OpenRouter key
- `KALIZA_APP_URL` — canonical deployed application URL
- `KALIZA_WORKER_SECRET` — long random secret protecting the agent and maintenance background functions
- `KALIZA_DIAGNOSTICS_SECRET` — server-only diagnostics access secret

## Flutterwave

- `FLUTTERWAVE_CLIENT_ID` — OAuth client ID for v4 API access
- `FLUTTERWAVE_CLIENT_SECRET` — OAuth client secret for v4 API access
- `FLUTTERWAVE_BASE_URL` — v4 sandbox or production API host
- `FLUTTERWAVE_WEBHOOK_SECRET` — webhook signature verification secret

Subscriptions renew manually through a new v4 payment. Kaliza does not use the v3 Card on File flow.

## Zernio

- `ZERNIO_API_KEY` — server-only workspace API key used for social publishing and connected profile operations.

## Important

- Copy `.environment.example` to `.environment` locally. The actual `.environment` file is ignored by Git.
- Never prefix secrets with `VITE_`; Vite variables are exposed to browser bundles.
- Service-role, OpenRouter, Flutterwave, Zernio and worker secrets must remain server-only.
- Netlify configuration cannot be verified from the Git repository. Confirm credential values and deploy contexts in the Netlify UI; never paste secret values into chat.
- Supabase Auth must allow the production domain and any deploy-preview URLs used for signup testing.
