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

Zernio:
- `ZERNIO_API_KEY` — one Kaliza workspace API key. The official `@zernio/node` SDK reads it directly from the environment; never expose it through a `VITE_*` variable.
- Zernio creates a per-webhook Standard Webhooks signing secret. Kaliza retrieves it through the SDK, encrypts it with a key derived from `KALIZA_WORKER_SECRET`, and verifies signed deliveries on `/api/webhooks/zernio`.

Zernio API v2 uses one profile per Kaliza business. Kaliza stores the business-to-provider-profile mapping in its own database; the v2 profile-create request accepts the profile name, not a customer-supplied external ID. Customer social accounts are connected inside that profile through the hosted authorization URL, and webhooks are routed using the provider profile ID. Do not ask customers to create Zernio accounts or expose the workspace API key. Account connection still requires the relevant platform owner to authorize access.

Flutterwave:
- `FLUTTERWAVE_CLIENT_ID`
- `FLUTTERWAVE_CLIENT_SECRET`
- `FLUTTERWAVE_BASE_URL` — v4 sandbox or production API host
- `FLUTTERWAVE_WEBHOOK_SECRET`

## Feature gates

- Set `KALIZA_NOTIFICATIONS_ENABLED=true` only after an active Zernio SMS sender is configured and phone verification is tested.
- Set `KALIZA_META_EXECUTION_ENABLED=true` only after the central Facebook connection, `metaads` connection, ad account, Page, wallet reservation and staged-boost confirmation have been verified.
- Set `KALIZA_CREATOR_CAMPAIGNS_ENABLED=true` only after creator-campaign economics and workspace funding are explicitly configured.

Keep operational gates disabled until credentials, Zernio profile creation, account authorization, webhook verification, credit settlement and end-to-end workflows have been verified. Creating a paused ad campaign is non-spending; activating ads, creating budgets or boosting posts must require explicit customer approval and a funded Kaliza advertising allocation.

## Security

Never commit `.environment`, `.env`, or real credentials. Never put service-role, OpenRouter, Flutterwave, Zernio or worker secrets in `VITE_*` variables.
