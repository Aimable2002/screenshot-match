# Kaliza environment configuration

## Local development

1. Copy `.environment.example` to `.environment`.
2. Fill in credentials issued for the Kaliza Supabase project and enabled providers.
3. Run the project scripts.

Vite loads `.environment` from the repository root. The real file is ignored by Git. Never commit it or put server secrets in browser-prefixed variables.

## Production (Netlify)

Netlify does not upload local files. Add the required variables to **Site configuration → Environment variables** for production and each deploy context. Configure the variables from `.environment.example` according to the workflows being enabled.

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

Flutterwave:

- `FLUTTERWAVE_CLIENT_ID`
- `FLUTTERWAVE_CLIENT_SECRET`
- `FLUTTERWAVE_BASE_URL` — v4 sandbox or production API host
All new payments use Flutterwave v4 hosted card checkout. Subscription plans are renewed manually with a new v4 card payment. Flutterwave's currently published Card on File setup uses a separate v3 initial-consent flow, so Kaliza does not use that unsupported path.
- `FLUTTERWAVE_WEBHOOK_SECRET`

Superclerk / Meta:

- `SUPERCLERK_API_KEY` — identifies the Superclerk workspace. Kaliza discovers the ready Meta Ads connection, selected ad account and promotable Page through the API. The key needs connection-read access and permission to run the Meta Ads tools; no workspace, connection, ad-account or Page ID environment variables are required.

Bird:

- `BIRD_API_KEY` — regional workspace API key (`bk_{region}_...`); Kaliza derives the regional API host from its prefix. No workspace ID or base URL is required.
- `BIRD_SMS_ORIGINATOR` — optional approved sender for custom transactional SMS. Phone verification uses Bird Verify's managed sender and does not require a sender ID. Without an approved custom sender, in-app notifications and OTP verification remain available while custom SMS alerts are withheld.

## Feature gates

Keep all gates false until migrations, credentials, provider connections and live workflow tests are verified:

- `KALIZA_AGENT_ENABLED`
- `KALIZA_AGENT_BILLING_ENFORCED`
- `KALIZA_PAYMENTS_ENABLED`
- `KALIZA_META_EXECUTION_ENABLED`
- `KALIZA_NOTIFICATIONS_ENABLED`

## Security

Never commit `.environment`, `.env`, or real credentials. Never put service-role, OpenRouter, Flutterwave, Superclerk, Bird or worker secrets in `VITE_*` variables. Use provider sandbox credentials until payment, webhook, campaign and notification workflows have passed end-to-end tests.
