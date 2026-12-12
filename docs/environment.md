# Kaliza environment configuration

## Local development

1. Copy `.environment.example` to `.environment`.
2. Fill in provider credentials and deployment secrets only.
3. Run the project scripts.

Vite loads `.environment` from the repository root. The real file is ignored by Git. Never commit it or put server secrets in browser-prefixed variables.

## Production (Netlify)

Netlify does not upload local files. Add the required credential and deployment-secret variables to **Site configuration → Environment variables** for production and each deploy context. Do not add service enablement switches, feature flags, operational limits, pricing, or other admin-configurable values to Netlify.

## Variable scope

Browser-visible configuration:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

Server-only Supabase:
- `KALIZA_SUPABASE_URL`
- `KALIZA_SUPABASE_PUBLISHABLE_KEY`
- `KALIZA_SUPABASE_SERVICE_ROLE_KEY`

AI and worker:
- `OPENROUTER_API_KEY`
- `KALIZA_APP_URL`
- `KALIZA_WORKER_SECRET`
- `KALIZA_DIAGNOSTICS_SECRET`

Zernio:
- `ZERNIO_API_KEY` — one Kaliza workspace API key. The official `@zernio/node` SDK reads it directly from the environment; never expose it through a `VITE_*` variable.
- Zernio creates a per-webhook Standard Webhooks signing secret. Kaliza retrieves it through the SDK, encrypts it with a key derived from `KALIZA_WORKER_SECRET`, and verifies signed deliveries on `/api/webhooks/zernio`.

Zernio API v2 uses one profile per Kaliza business. Kaliza stores the business-to-provider-profile mapping in its own database; the v2 profile-create request accepts the profile name, not a customer-supplied external ID. Customer social accounts are connected inside that profile through the hosted authorization URL, and webhooks are routed using the provider profile ID. Do not ask customers to create Zernio accounts or expose the workspace API key. Account connection still requires the relevant platform owner to authorize access.

Flutterwave:
- `FLUTTERWAVE_CLIENT_ID`
- `FLUTTERWAVE_CLIENT_SECRET`
- `FLUTTERWAVE_BASE_URL` — v4 sandbox or production API host
- `FLUTTERWAVE_WEBHOOK_SECRET`

## Operational configuration

All service switches (enabled/disabled), feature availability, operational limits, pricing and business rules must be read from the admin-managed `platform_config` database record or their corresponding admin-managed database tables. Admins change these values in the Kaliza Admin console. Runtime code must not use environment variables as a second source of truth or override for these settings.

Environment variables are reserved for credentials, signing secrets, provider endpoints and deployment-specific infrastructure values.

## Security

Never commit `.environment`, `.env`, or real credentials. Never put service-role, OpenRouter, Flutterwave, Zernio or worker secrets in `VITE_*` variables.
