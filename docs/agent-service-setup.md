# Kaliza agent service deployment

## Runtime flow

The authenticated application creates a business-scoped conversation and queues an agent task. The protected Render application endpoint `/api/internal/agent-task` verifies `KALIZA_WORKER_SECRET` and invokes the server-side agent processor. The processor revalidates the Supabase access token and selected business ownership, reserves credits, loads only that business's profile and knowledge, uses OpenRouter Auto Router, records tool executions and settles or releases the reservation.

The browser polls the task status and loads the persisted assistant response after completion. The client never supplies its own credit amount, provider cost or retail price.

The optional external scheduler (not included in Render Free) invokes the protected `/api/internal/maintenance` endpoint every five minutes. It synchronizes Meta campaign performance, applies eligible optimization policies, processes pending creative/artifact jobs, updates integration health and performs retention/stale-task maintenance. optional external scheduler (not included in Render Free) executions are visible in the Render Dashboard; use a manual POST to the protected maintenance endpoint for an authenticated operational check.

## Database

Apply every SQL file in `db/migrations` in ascending numeric order before enabling the agent. This includes `0041_agent_credit_reservation_extension.sql`, `0042_ai_credit_debt_rollover.sql`, `0043_secure_ai_debt_guard.sql`, and `0044_allow_ai_tasks_on_negative_balance.sql`. A successful task is settled atomically for its full actual usage. Any remaining daily, subscription, and purchased credits are consumed first; only the amount beyond all available credits is recorded as account debt. The next verified AI credit top-up or subscription credit grant automatically repays that debt before remaining credits become available. Advertising deposits remain segregated and are never diverted to AI debt. New AI tasks require a strictly positive spendable AI credit balance and no outstanding debt. Existing in-flight tasks continue using their original reservation, and full actual usage is settled after execution; any unpaid overage increases debt until the next AI top-up or subscription credit grant. The agent is not stopped by per-response token, tool-call, or research-result ceilings.

1. `db/migrations/0001_core.sql`
2. `db/migrations/0002_business_agent_memory.sql`
3. `db/migrations/0003_operations_engine.sql`
4. `db/migrations/0004_security_hardening.sql`
5. `db/migrations/0005_invoker_role_check.sql`
6. `db/migrations/0006_video_duration_model_range.sql`
7. `db/migrations/0007_video_job_leases.sql`
8. `db/migrations/0008_document_processing_limits.sql`
9. `db/migrations/0009_ai_usage_metadata.sql`
10. `db/migrations/0010_private_challenge_policy.sql`
11. `db/migrations/0011_rls_performance_hardening.sql`
12. `db/migrations/0012_artifact_size_limit.sql`
13. `db/migrations/0013_image_edit_provenance.sql`
14. `db/migrations/0014_business_rate_limits.sql`
15. `db/migrations/0015_rate_limit_concurrency_leases.sql`

The operations migration includes atomic credit reservation/settlement/release functions, business knowledge and embeddings, agent task lifecycle, campaigns, wallet ledger, payment intents, subscriptions, withdrawals, creative jobs, phone verification and notification records. The migration directory is the source of truth: apply every numbered SQL migration in ascending order and confirm that each succeeds in the intended Supabase project.

### Durable task continuation

Agent tasks are durable for both free and paid accounts. The worker checkpoints model messages, completed tool outputs, usage totals and provider metadata as execution progresses. Recoverable provider funding, rate-limit and availability failures pause the existing task while retaining its original AI reservation. The owner can continue it from the Agent workspace after the blocker clears. Continuation reuses that reservation and checkpoint; it does not create a new task or charge a second reservation.

A new task still requires positive spendable AI credits and no outstanding AI usage debt. An already-started task can finish against its original reservation; any overage is settled through the existing debt accounting. Advertising wallet funds are separate and never repay AI debt. A provider's API balance is also independent of the customer's AI credit balance.

If a worker stops while a tool event is still marked running, maintenance flags the task for reconciliation rather than replaying an external action with an unknown outcome. Stale tasks with no ambiguous running tool event are paused and made resumable.

## Local environment

Copy `.environment.example` to `.environment` and populate the project-specific values. The real `.environment` file is ignored by Git. Never commit it or paste secret values into source control or chat.

## Required server variables

- `KALIZA_SUPABASE_URL`
- `KALIZA_SUPABASE_PUBLISHABLE_KEY`
- `KALIZA_SUPABASE_SERVICE_ROLE_KEY`
- `OPENROUTER_API_KEY`
- `KALIZA_APP_URL`
- `KALIZA_WORKER_SECRET`

Provider credentials are additionally required for the specific workflow being enabled: Zernio for social and messaging workflows, and Flutterwave for payments.

## Feature gates

Keep all gates disabled until the matching migrations, provider credentials, admin configuration and live end-to-end tests have been verified:

- `KALIZA_AGENT_ENABLED=false`
- `KALIZA_AGENT_BILLING_ENFORCED=false`
- `KALIZA_PAYMENTS_ENABLED=false`
- `KALIZA_META_EXECUTION_ENABLED=false`
- `KALIZA_NOTIFICATIONS_ENABLED=false`

Both the environment gate and the matching `platform_config` switch must be enabled. The agent must not be enabled unless credit reservation and settlement are active.

## Safety

- All business data and retrieval are scoped by `business_id`.
- The service-role key and provider keys are server-only.
- Worker requests require the shared secret and user access tokens are independently revalidated.
- Payment allocation occurs only after server-side provider verification.
- Meta campaign execution requires explicit owner intent and a confirmed wallet reservation.
- Provider credentials alone do not prove that a provider connection is healthy.
- A green build does not verify the Supabase schema, Render internal task endpoint and Cron Job or live provider credentials.
