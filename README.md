# Kaliza Growth Platform

Kaliza is a business intelligence platform. It connects business-specific context, eligible shared intelligence and market research to help businesses understand their position, discover opportunities and make better-informed decisions. Execution capabilities—including advertising—apply and test those decisions; they are not the product's identity.

## Stack

- React 19, TypeScript, TanStack Start/Router, Vite and Tailwind
- Supabase Auth, Postgres, Storage and Row Level Security
- OpenRouter for agent inference, embeddings and creative generation
- Zernio API v2 for social publishing, inbox, messaging, ads, analytics, phone and tracking
- Flutterwave v4 for payments and webhook reconciliation
- Zernio API v2 for SMS, WhatsApp and telephony
- Netlify background functions for queued agent tasks and scheduled maintenance

## Local development

\`\`\`sh
bun install
cp .environment.example .environment
# Fill in the values described in docs/environment.md
bun run dev
\`\`\`

Validation:

\`\`\`sh
bun run test
bun run build
\`\`\`

## Production integrations

The new workspace calls the existing production services in \`src/lib\`. The backend modules, Netlify workers, database migrations and database tests are kept together in this repository. The customer-facing interface does not use mock businesses, mock campaigns, simulated payments or simulated agent replies.

Key routes:

- \`/\` — authenticated AI growth workspace
- \`/onboarding\` — create a business and continue onboarding with the agent
- \`/wallet\` — advertising deposits, allocation, ledger and withdrawals
- \`/billing\` — subscription and AI usage/top-ups
- \`/admin\` — internal platform administration
- \`/settings\` and \`/notifications\` — account preferences and notification history
- \`/api/webhooks/flutterwave\` — verified Flutterwave webhook endpoint

The intelligence workspace can read and update structured business profiles, save and review business knowledge, use uploaded business documents, work with supported execution data such as Meta campaigns, and access shared intelligence according to subscription entitlements.

## Database

\`db/migrations\` and \`db/tests\` are the migration and database-test source of truth copied from the existing Kaliza project. The existing Supabase project already contains the schema; do not blindly replay these migrations against a live database. Apply only unapplied migrations through the normal reviewed migration process.

## Deployment and secrets

Netlify deployment configuration is intentionally left for the repository owner. The Netlify environment variables, build context, functions and webhook URL must be configured in the Netlify site before enabling live operations.

Read:

- \`docs/environment.md\`
- \`docs/netlify-environment.md\`
- \`docs/operations-runbook.md\`
- \`docs/agent-service-setup.md\`

Never commit \`.environment\`, \`.env\` files or provider credentials. Keep server secrets out of \`VITE_*\` variables.

Keep the server feature switches and matching \`platform_config\` controls disabled until the corresponding credentials, provider connections, webhook verification, credit settlement and end-to-end workflows have been verified. The Admin Console exposes operational configuration; enabling Meta execution or payments can cause real external actions and must be deliberate.
