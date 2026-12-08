# Netlify environment configuration

The repository reads local variables from `.environment` during local development/builds. Netlify does not upload that file; add the same variable names under **Site configuration → Environment variables** for production and each deploy context.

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

## Flutterwave

- `FLUTTERWAVE_CLIENT_ID` — OAuth client ID for v4 API access
- `FLUTTERWAVE_CLIENT_SECRET` — OAuth client secret for v4 API access
- `FLUTTERWAVE_BASE_URL` — v4 sandbox or production API host
Subscriptions renew manually through a new v4 card payment. Kaliza does not use the v3 Card on File flow.
- `FLUTTERWAVE_WEBHOOK_SECRET`

## Superclerk / Meta

- `SUPERCLERK_API_KEY` — the API key identifies the workspace; Kaliza discovers the ready Meta Ads connection and assets. Required permissions: connections:read and Meta Ads tool execution.

## Bird

- `BIRD_API_KEY` — regional workspace key (`bk_{region}_...`); Kaliza derives the regional host from the key. No workspace ID or base URL is required.
- `BIRD_SMS_ORIGINATOR` — optional approved sender for custom transactional SMS. Bird Verify handles OTP delivery with shared senders and does not require this setting. Custom free-form SMS requires an approved sender in the Bird workspace.

## Feature gates

Keep all values false until database migrations, provider credentials, webhook verification and end-to-end tests are complete:

- `KALIZA_AGENT_ENABLED=false`
- `KALIZA_AGENT_BILLING_ENFORCED=false`
- `KALIZA_PAYMENTS_ENABLED=false`
- `KALIZA_META_EXECUTION_ENABLED=false`
- `KALIZA_NOTIFICATIONS_ENABLED=false`

A feature also requires its corresponding `platform_config` switch to be enabled. Do not enable the AI agent unless atomic credit reservation and settlement are verified.

## Important

- Copy `.environment.example` to `.environment` locally. The actual `.environment` file is ignored by Git.
- Never prefix secrets with `VITE_`; Vite variables are exposed to browser bundles.
- The service-role, OpenRouter, Flutterwave, Superclerk, Bird and worker secrets must remain server-only.
- Netlify configuration cannot be verified from the Git repository. Confirm values and deploy contexts in the Netlify UI; never paste secret values into chat.
- Supabase Auth must allow the production domain and any deploy-preview URLs used for signup testing.
