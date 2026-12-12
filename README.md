# Kaliza

Kaliza is an AI-powered marketing and business-growth platform. It connects business context, market research, campaign intelligence and approved execution through a unified agent workspace.

## Stack

- React 19, TypeScript, TanStack Start/Router, Vite and Nitro
- Node.js production server
- Supabase Auth, Postgres, Storage and Row Level Security
- OpenRouter for agent inference, embeddings and creative generation
- Zernio API v2 for social publishing, inbox, messaging, ads and analytics
- Flutterwave v4 for payments and webhook reconciliation
- Render Free Web Service for the application

## Local development

```sh
bun install
cp .environment.example .environment
bun run dev
```

Validation and production commands:

```sh
npm run build
npm start
npm test
```

`npm start` runs the compiled Node.js server from `.output/server/index.mjs`.

## Render deployment

The repository includes `render.yaml`. In Render, choose **New → Blueprint** and connect this repository on the `main` branch. Render provisions:

- `kaliza-web`: Node.js web service, health check at `/health`
- `kaliza-maintenance`: scheduled job every five minutes

The Blueprint uses:

- Build: `npm install && npm run build`
- Start: `npm start`
- Nitro preset: `render-com`
- Host: `0.0.0.0`

Add the credential values requested by the Blueprint in the Render Dashboard. The same `KALIZA_WORKER_SECRET` must be set on the web service. The application uses Render's `RENDER_EXTERNAL_URL` automatically; no hardcoded application URL is required.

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
- `KALIZA_WORKER_SECRET`

Do not put secrets in `render.yaml`, source control or any `VITE_*` variable. Operational feature switches and service enablement remain in the Admin-managed Supabase `platform_config` table, not environment variables.

After the first deploy:

1. Confirm `https://kaliza-web.onrender.com/health` returns HTTP 200.
2. Update the Flutterwave webhook URL to `https://YOUR-DOMAIN/api/webhooks/flutterwave`.
3. Update the Zernio webhook URL to the corresponding application webhook route.
4. Add the production application URL to Supabase Auth's allowed redirect URLs.
5. Run an end-to-end test of sign-in, package checkout, mobile-money/card payment, webhook reconciliation, agent tasks and scheduled maintenance before switching customer traffic.

The authenticated `/api/internal/maintenance` endpoint remains available for authorized/manual execution; Render Free does not include Cron Jobs. Agent tasks use `/api/internal/agent-task`. Both are protected by the shared worker secret.

## Production integrations

The application does not use mock businesses, simulated payments or simulated agent replies. Server-side integrations are implemented in `src/lib` and `src/server`.

Key routes:

- `/` — authenticated AI growth workspace
- `/onboarding` — create a business and continue onboarding
- `/wallet` — advertising deposits, allocation, ledger and withdrawals
- `/billing` — subscriptions and AI usage/top-ups
- `/admin` — internal platform administration
- `/api/webhooks/flutterwave` — verified Flutterwave webhook endpoint
- `/api/webhooks/zernio` — verified Zernio webhook endpoint
- `/health` — Render health check

## Database

`db/migrations` and `db/tests` are the database migration and test source of truth. The existing Supabase project already contains the schema; do not blindly replay migrations against a live database. Apply only unapplied migrations through the normal reviewed migration process.

Never commit `.environment`, `.env` files or provider credentials. Keep server secrets out of `VITE_*` variables.


## Render Free plan limitations

This Blueprint provisions only one Free web service. Render Free web services spin down after 15 minutes without inbound traffic and can take about one minute to wake. The free plan does not provide Cron Jobs or Background Workers, so continuous background processing and automatic scheduled maintenance are not included. This is suitable for a free deployment preview, not always-on production hosting.
