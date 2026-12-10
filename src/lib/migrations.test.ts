import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(process.cwd(), "db/migrations/0003_operations_engine.sql");
const migration = readFileSync(migrationPath, "utf8");
const allMigrations = [
  "0001_core.sql",
  "0002_business_agent_memory.sql",
  "0003_operations_engine.sql",
  "0004_security_hardening.sql",
  "0005_invoker_role_check.sql",
  "0006_video_duration_model_range.sql",
  "0007_video_job_leases.sql",
  "0008_document_processing_limits.sql",
  "0009_ai_usage_metadata.sql",
  "0010_private_challenge_policy.sql",
  "0011_rls_performance_hardening.sql",
  "0012_artifact_size_limit.sql",
  "0013_image_edit_provenance.sql",
  "0014_business_rate_limits.sql",
  "0015_rate_limit_concurrency_leases.sql",
  "0016_agent_task_queued_status.sql",
  "0017_platform_config_column_security.sql",
  "0018_low_balance_campaign_enforcement.sql",
  "0019_wallet_summary_rpc.sql",
  "0020_wallet_summary_admin_access.sql",
  "0021_platform_config_selector_access.sql",
  "0022_wallet_summary_invoker_security.sql",
  "0023_business_onboarding_drafts.sql",
  "0024_business_initial_budget_currency.sql",
  "0025_business_profile_column_security.sql",
  "0026_customer_write_privilege_hardening.sql",
  "0027_customer_read_column_security.sql",
  "0028_wallet_summary_effective_role_guard.sql",
  "0029_withdrawal_action_validation.sql",
  "0030_withdrawal_request_idempotency_fix.sql",
  "0031_flutterwave_v4_only.sql",
  "0032_cross_business_intelligence.sql",
  "0033_intelligence_source_refresh_triggers.sql",
  "0034_intelligence_opportunity_evidence.sql",
  "0035_growth_learning_engine.sql",
  "0036_growth_learning_fk_indexes.sql",
  "0037_growth_agent_tool_idempotency.sql",
  "0038_universal_contribution_paid_intelligence_access.sql",
  "0039_private_shared_intelligence_entitlement_lookup.sql",
  "0040_free_plan_cannot_access_shared_intelligence.sql",
  "0041_agent_credit_reservation_extension.sql",
  "0042_ai_credit_debt_rollover.sql",
  "0043_secure_ai_debt_guard.sql",
  "0044_allow_ai_tasks_on_negative_balance.sql",
  "0045_gate_new_ai_tasks_only.sql",
  "0046_durable_agent_task_resume.sql",
  "0047_idempotent_agent_task_credit_reservation.sql",
  "0048_resume_unstarted_agent_tasks.sql",
  "0049_serialize_agent_task_credit_reservations.sql",
  "0050_agent_task_resume_rate_limit_leases.sql",
  "0051_provider_reported_ai_costs.sql",
  "0052_openrouter_embedding_model_registry.sql",
  "0053_campaign_agent_monitoring.sql",
  "0054_campaign_monitoring_approvals.sql",
  "0055_admin_package_pricing_and_purchase_snapshots.sql",
  "0056_version_ai_credit_package_pricing.sql",
  "0057_snapshot_subscription_purchase_terms.sql",
  "0058_snapshot_full_subscription_package_terms.sql",
  "0059_user_workspace_items.sql",
  "0060_independent_agent_workspaces.sql",
  "0061_independent_agent_task_events.sql",
  "0062_agent_task_workspace_context.sql",
  "0063_workspace_policy_and_trigger_hardening.sql",
  "0064_workspace_knowledge_memory.sql",
  "0065_scope_workspace_memory_to_item_lifecycle.sql",
  "0066_conversation_workspace_context.sql",
  "0067_service_role_workspace_item_access.sql",
  "service_role_workspace_item_access.sql",
]
  .map((file) => readFileSync(resolve(process.cwd(), "db/migrations", file), "utf8"))
  .join("\n");
function collectSourceFiles(directory: string): string[] {
  return readdirSync(resolve(process.cwd(), directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const relative = directory + "/" + entry.name;
      if (entry.isDirectory()) return collectSourceFiles(relative);
      return /\.(ts|tsx|mts)$/.test(entry.name) ? [relative] : [];
    },
  );
}
const applicationSources = [
  ...collectSourceFiles("src"),
  ...collectSourceFiles("netlify/functions"),
].map((file) => readFileSync(resolve(process.cwd(), file), "utf8"));

describe("operations migration contract", () => {
  it("supports independent user workspaces without weakening business ownership", () => {
    const workspaceMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0060_independent_agent_workspaces.sql"),
      "utf8",
    );
    expect(workspaceMigration).toContain("alter column business_id drop not null");
    expect(workspaceMigration).toContain("business_id is null and user_id = (select auth.uid())");
    expect(workspaceMigration).toContain("kaliza_consume_user_rate_limit");
    expect(workspaceMigration).toContain("kaliza_reserve_ai_credits");
    expect(workspaceMigration).toContain("coalesce(acct.debt_credits,0) > 0 or available <= 0");
    expect(workspaceMigration).toContain("p_business_id is not null and not exists");
    const taskEventsMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0061_independent_agent_task_events.sql"),
      "utf8",
    );
    const contextMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0062_agent_task_workspace_context.sql"),
      "utf8",
    );
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    const worker = readFileSync(resolve(process.cwd(), "netlify/functions/kaliza-agent-task.mts"), "utf8");
    expect(taskEventsMigration).toContain("agent_task_events alter column business_id drop not null");
    expect(contextMigration).toContain("workspace_item_id uuid references public.workspace_items(id)");
    expect(agent).toContain("runWorkspaceAgentRequest");
    expect(agent).toContain("processWorkspaceAgentRequest");
    expect(agent).toContain("kaliza_consume_user_rate_limit");
    expect(agent).toContain("independent_workspace_agent");
    expect(worker).toContain('.from("user_rate_limit_events")');
    const adminFunctions = readFileSync(resolve(process.cwd(), "src/lib/admin.functions.ts"), "utf8");
    const adminSettings = readFileSync(resolve(process.cwd(), "src/routes/admin.settings.tsx"), "utf8");
    expect(adminFunctions).toContain("agent_max_requests_per_user_per_hour: z.number()");
    expect(adminFunctions).toContain("agent_max_concurrent_tasks_per_user: z.number()");
    expect(adminSettings).toContain("Maximum independent workspace requests per user per hour");
    expect(adminSettings).toContain("Maximum concurrent independent workspace tasks per user");
    const hardeningMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0063_workspace_policy_and_trigger_hardening.sql"),
      "utf8",
    );
    expect(hardeningMigration).toContain("security invoker");
    expect(hardeningMigration).toContain("drop policy if exists \"authenticated_read_all\"");
    expect(hardeningMigration).toContain("business_id is null and user_id = (select auth.uid())");
    const workspaceMemoryMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0064_workspace_knowledge_memory.sql"),
      "utf8",
    );
    expect(workspaceMemoryMigration).toContain("create table if not exists public.workspace_knowledge");
    expect(workspaceMemoryMigration).toContain("owner_id = (select auth.uid())");
    const serviceRoleCompatibilityMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/service_role_workspace_item_access.sql"),
      "utf8",
    );
    expect(serviceRoleCompatibilityMigration).toContain("grant select, insert, update, delete on public.workspace_items to service_role");

    const workspaceMemoryLifecycle = readFileSync(
      resolve(process.cwd(), "db/migrations/0065_scope_workspace_memory_to_item_lifecycle.sql"),
      "utf8",
    );
    expect(workspaceMemoryLifecycle).toContain("on delete cascade");
    const conversationContextMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0066_conversation_workspace_context.sql"),
      "utf8",
    );
    expect(conversationContextMigration).toContain("workspace_item_id uuid");
    const workspaceServiceAccess = readFileSync(
      resolve(process.cwd(), "db/migrations/0067_service_role_workspace_item_access.sql"),
      "utf8",
    );
    expect(workspaceServiceAccess).toContain("grant select, insert, update, delete on public.workspace_items to service_role");


    const independentAgent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    const independentWorkspaceUi = readFileSync(resolve(process.cwd(), "src/features/agent/independent-workspace.tsx"), "utf8");
    expect(independentAgent).toContain("getWorkspaceAgentTaskStatus");
    expect(independentAgent).toContain('error_code: insufficient ? "insufficient_credits" : "credit_reservation"');
    expect(independentWorkspaceUi).toContain('errorCode === "insufficient_credits"');
    expect(independentWorkspaceUi).toContain("getWorkspaceAgentTaskStatus");
    expect(independentWorkspaceUi).not.toContain('.from("agent_tasks").select');
    expect(independentWorkspaceUi).toContain("latestConversationTask");
    expect(independentAgent).toContain("save_workspace_knowledge");
    expect(independentAgent).toContain("Private long-term workspace memory");
    expect(independentAgent).toContain("workspace_memory_saved");
    expect(independentAgent).toContain("PRIVATE IDEA/PROJECT MEMORY");
    expect(independentAgent).toContain("setWorkspaceConversationContext");

    expect(independentAgent).toContain('if (existingTask.status === "completed" || existingTask.status === "needs_attention")');
    expect(independentAgent).toContain('name: "research_external_market"');
    expect(independentAgent).toContain('name: "save_workspace_knowledge"');
    expect(independentAgent.match(/messages\.push\(\{ role: "assistant", content: content \|\| null, tool_calls: \[call\] \}\);/g)).toHaveLength(1);
    expect(worker).toContain('payload.businessId');

  });

  it("has balanced PostgreSQL dollar-quoted function bodies", () => {
    expect((migration.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect(migration).not.toMatch(/end\s+\$;/);
    expect(migration).not.toContain("\\n");
    expect(migration).not.toMatch(/security definer set search_path[^\\n]* as \\$(?:\\n|$)/i);
  });

  it("creates campaign and withdrawal request keys only after their tables exist", () => {
    const campaigns = migration.indexOf("create table if not exists public.campaigns");
    const campaignKey = migration.indexOf("campaigns_request_id_idx");
    const withdrawals = migration.indexOf("create table if not exists public.withdrawal_requests");
    const withdrawalKey = migration.indexOf("withdrawal_requests_request_id_idx");
    expect(campaigns).toBeGreaterThanOrEqual(0);
    expect(withdrawals).toBeGreaterThan(campaigns);
    expect(campaignKey).toBeGreaterThan(campaigns);
    expect(withdrawalKey).toBeGreaterThan(withdrawals);
  });

  it("creates Meta spend reconciliation storage before its RPC function", () => {
    const table = migration.indexOf("create table if not exists public.meta_spend_reconciliations");
    const fn = migration.indexOf("create or replace function public.kaliza_reconcile_meta_spend");
    expect(table).toBeGreaterThanOrEqual(0);
    expect(fn).toBeGreaterThan(table);
  });

  it("defines the campaign reservation RPC used by the application", () => {
    expect(migration).toContain("create or replace function public.kaliza_reserve_campaign_budget");
    expect(allMigrations).toContain(
      "create or replace function public.kaliza_claim_video_generation_jobs",
    );
    expect(allMigrations).toContain(
      "create or replace function public.kaliza_settle_ai_credits_with_metadata",
    );
    expect(migration).toContain("grant execute on function public.kaliza_reserve_campaign_budget");
  });

  it("defines every Postgres RPC called by application server functions", () => {
    const defined = new Set(
      [...allMigrations.matchAll(/create(?: or replace)? function public\.([a-z_]+)/gi)].map(
        (match) => match[1],
      ),
    );
    const called = new Set(
      applicationSources.flatMap((source) =>
        [...source.matchAll(/\.rpc\(\s*["']([^"']+)/g)].map((match) => match[1]),
      ),
    );
    expect([...called].filter((name) => !defined.has(name)).sort()).toEqual([]);
  });

  it("allows the queued state persisted by the agent dispatcher", () => {
    expect(allMigrations).toContain(
      "check (status in ('queued', 'processing', 'completed', 'failed', 'needs_attention'))",
    );
    const worker = readFileSync(
      resolve(process.cwd(), "netlify/functions/kaliza-agent-task.mts"),
      "utf8",
    );
    expect(worker).toContain('.in("status", ["queued", "processing"])');
    expect(worker).toContain('status: "needs_attention"');
  });


  it("keeps internal platform configuration columns private", () => {
    const configMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0017_platform_config_column_security.sql"),
      "utf8",
    );
    expect(configMigration).toContain("revoke select on public.platform_config from anon, authenticated");
    expect(configMigration).toContain("business_artifact_max_size_bytes");
    const selectorMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0021_platform_config_selector_access.sql"),
      "utf8",
    );
    expect(selectorMigration).toContain("grant select (id) on public.platform_config to authenticated");
    expect(configMigration).not.toContain("grant select on public.platform_config to authenticated");
    const admin = readFileSync(resolve(process.cwd(), "src/lib/admin.functions.ts"), "utf8");
    const adminRoute = readFileSync(resolve(process.cwd(), "src/routes/admin.settings.tsx"), "utf8");
    expect(admin).toContain("export const getAdminPlatformConfig");
    expect(admin).toContain("const { admin } = await requireAdmin(data.accessToken)");
    expect(adminRoute).toContain("getAdminPlatformConfig");
    expect(adminRoute).not.toContain('.from("platform_config")');
  });


  it("blocks launches and enforces low-balance campaign pause and resume policy", () => {
    const lowBalanceMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0018_low_balance_campaign_enforcement.sql"),
      "utf8",
    );
    expect(lowBalanceMigration).toContain("'withdrawal_pending','provider_pause_pending','low_balance'");
    const campaigns = readFileSync(resolve(process.cwd(), "src/lib/campaigns.functions.ts"), "utf8");
    const maintenance = readFileSync(
      resolve(process.cwd(), "netlify/functions/kaliza-maintenance.mts"),
      "utf8",
    );
    expect(campaigns).toContain("export async function enforceLowAdvertisingBalances");
    expect(campaigns).toContain('pause_reason: "low_balance"');
    expect(campaigns).toContain('.eq("pause_reason", "low_balance")');
    expect(campaigns).toContain('.eq("manually_paused", false)');
    expect(campaigns).toContain('providerData["endsAt"]');
    expect(campaigns).toContain('status: lowBalancePause ? "paused" : "failed"');
    expect(campaigns).toContain('pendingPauseReason: "low_balance"');
    expect(maintenance).toContain("enforceLowAdvertisingBalances");
  });


  it("validates withdrawal lifecycle actions and preserves request idempotency", () => {
    const actionMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0029_withdrawal_action_validation.sql"),
      "utf8",
    );
    const requestMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0030_withdrawal_request_idempotency_fix.sql"),
      "utf8",
    );
    const lifecycleTest = readFileSync(
      resolve(process.cwd(), "db/tests/withdrawal_lifecycle.sql"),
      "utf8",
    );
    expect(actionMigration).toContain("payout reference required");
    expect(actionMigration).toContain("administrator reconciliation note required");
    expect(requestMigration).toContain("v_withdrawal_id");
    expect(requestMigration).toContain("wr.request_id=p_request_id");
    expect(lifecycleTest).toContain("withdrawal retry duplicated the freeze ledger entry");
    expect(lifecycleTest).toContain("duplicate payout transition was accepted");
    expect(lifecycleTest).toContain("rollback;");
  });

  it("keeps a reproducible two-business tenant isolation integration check", () => {
    const tenantTest = readFileSync(
      resolve(process.cwd(), "db/tests/tenant_isolation.sql"),
      "utf8",
    );
    expect(tenantTest).toContain("set local role authenticated");
    expect(tenantTest).toContain("conversation isolation failed");
    expect(tenantTest).toContain("knowledge isolation failed");
    expect(tenantTest).toContain("artifact isolation failed");
    expect(tenantTest).toContain("cross-business wallet access was not denied");
    expect(tenantTest).toContain("rollback;");
  });

  it("uses a permission-checked database aggregate for wallet balances", () => {
    const walletMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0019_wallet_summary_rpc.sql"),
      "utf8",
    );
    const business = readFileSync(resolve(process.cwd(), "src/lib/business.ts"), "utf8");
    const notifications = readFileSync(
      resolve(process.cwd(), "src/lib/notifications.server.ts"),
      "utf8",
    );
    const campaigns = readFileSync(resolve(process.cwd(), "src/lib/campaigns.functions.ts"), "utf8");
    expect(walletMigration).toContain("auth.uid()");
    expect(walletMigration).toContain("public.has_role(v_user_id,'admin')");
    const adminAccessMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0020_wallet_summary_admin_access.sql"),
      "utf8",
    );
    expect(adminAccessMigration).toContain("session_user <> 'postgres'");
    expect(walletMigration).toContain("remaining_minor");
    expect(walletMigration).toContain("grant execute on function public.kaliza_get_wallet_summary(uuid) to authenticated,service_role");
    const invokerMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0022_wallet_summary_invoker_security.sql"),
      "utf8",
    );
    expect(invokerMigration).toContain("security invoker");
    expect(invokerMigration).toContain("from public.ledger_entries");
    const effectiveRoleMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0028_wallet_summary_effective_role_guard.sql"),
      "utf8",
    );
    expect(effectiveRoleMigration).toContain("current_user <> 'postgres'");
    expect(effectiveRoleMigration).not.toContain("session_user <> 'postgres'");
    expect(business).toContain('.rpc("kaliza_get_wallet_summary"');
    expect(business).not.toContain('.from("ledger_entries")');
    expect(notifications).toContain('rpc("kaliza_get_wallet_summary"');
    expect(campaigns).toContain('rpc("kaliza_get_wallet_summary"');
  });

  it("limits customer reads to product-facing fields and hides provider cost data", () => {
    const readMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0027_customer_read_column_security.sql"),
      "utf8",
    );
    const agent = readFileSync(resolve(process.cwd(), "src/features/agent/production-workspace.tsx"), "utf8");
    const billing = readFileSync(resolve(process.cwd(), "src/routes/billing.tsx"), "utf8");
    const wallet = readFileSync(resolve(process.cwd(), "src/routes/wallet.tsx"), "utf8");
    const admin = readFileSync(resolve(process.cwd(), "src/routes/admin.settings.tsx"), "utf8");
    expect(readMigration).toContain("revoke select on public.ai_usage_events from anon, authenticated");
    expect(readMigration).not.toContain("provider_cost_usd");
    expect(readMigration).toContain("customer_message");
    expect(agent).toContain('.select("id,status,result_text,error_code")');
    expect(billing).not.toContain("provider_subscription_id");
    expect(wallet).toContain("customer_message");
    expect(wallet).not.toContain("admin_note");
    expect(admin).toContain("operations.data?.withdrawals");
    expect(admin).not.toContain('"id,business_id,user_id,requested_minor,approved_minor,currency,status,admin_note,payout_reference,requested_at,businesses(name)"');
  });

  it("keeps business operational state and provider-owned records server-controlled", () => {
    const businessWriteMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0025_business_profile_column_security.sql"),
      "utf8",
    );
    const customerWriteMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0026_customer_write_privilege_hardening.sql"),
      "utf8",
    );
    const businessRoute = readFileSync(resolve(process.cwd(), "src/routes/onboarding.tsx"), "utf8");
    expect(businessWriteMigration).toContain("revoke insert, update on public.businesses from authenticated");
    expect(businessWriteMigration).toContain("grant update (");
    expect(businessWriteMigration).not.toContain("marketing_status,");
    expect(customerWriteMigration).toContain("revoke insert on public.withdrawal_requests from authenticated");
    expect(customerWriteMigration).toContain("revoke update on public.notifications from authenticated");
    expect(customerWriteMigration).not.toContain("processing_status");
    expect(businessRoute).not.toContain('processing_status: "pending"');
  });

  it("persists onboarding drafts privately per authenticated user", () => {
    const draftMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0023_business_onboarding_drafts.sql"),
      "utf8",
    );
    const onboarding = readFileSync(resolve(process.cwd(), "src/routes/onboarding.tsx"), "utf8");
    expect(draftMigration).toContain("user_id uuid not null unique references auth.users(id)");
    expect(draftMigration).toContain("enable row level security");
    expect(draftMigration).toContain("user_id = (select auth.uid())");
    expect(draftMigration).toContain("grant select, insert, update, delete");
    expect(onboarding).toContain('.from("business_onboarding_drafts")');
    expect(onboarding).toContain("onConflict: \"user_id\"");
    expect(onboarding).toContain("Restoring your workspace setup");
    expect(onboarding).toContain("setDraftSaveState");
    expect(onboarding).toContain("toMinorUnits(Number(values.initial_budget), currencyPrecision)");
    expect(onboarding).toContain("Start with an idea, project or business");
    expect(onboarding).toContain("initial_budget_currency: budget === null ? null : currency");
    expect(allMigrations).toContain("add column if not exists initial_budget_currency text");
    const agentPage = readFileSync(resolve(process.cwd(), "src/features/agent/production-workspace.tsx"), "utf8");
    const agentFunctions = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    expect(agentPage).toContain('.get("onboarding") !== "1"');
    expect(agentPage).toContain("single most useful next question");
    expect(agentFunctions).toContain("ADAPTIVE BUSINESS ONBOARDING");
    expect(agentFunctions).toContain("do not follow a fixed checklist");
    expect(agentFunctions).toContain("save_business_knowledge with factStatus confirmed");
  });

  it("enforces Flutterwave v4 for all payment intents", () => {
    const migration = readFileSync(
      resolve(process.cwd(), "db/migrations/0031_flutterwave_v4_only.sql"),
      "utf8",
    );
    expect(migration).toContain("provider_version = 'v4'");
    expect(migration).toContain("provider_version set default 'v4'");
    expect(migration).toContain("Cannot enforce Flutterwave v4-only payments while legacy payment intents remain");
  });

  it("preserves request idempotency and original campaign state during withdrawal reconciliation", () => {
    const withdrawals = readFileSync(
      resolve(process.cwd(), "src/lib/withdrawals.functions.ts"),
      "utf8",
    );
    expect(withdrawals).toContain('.select("status")');
    expect(withdrawals).toContain('currentWithdrawal.status !== "reconciling"');
    expect(withdrawals).toContain('.eq("status", "reconciling")');
    expect(withdrawals).toContain('status: campaign.status');
    expect(withdrawals).not.toContain('status: "active",\n            pause_reason: "provider_pause_pending"');
  });

  it("releases stale agent rate-limit leases using the active attempt ID", () => {
    const maintenance = readFileSync(
      resolve(process.cwd(), "netlify/functions/kaliza-maintenance.mts"),
      "utf8",
    );
    expect(maintenance).toContain('.select("id,request_id,business_id,active_rate_limit_request_id")');
    expect(maintenance).toContain("task.active_rate_limit_request_id ?? task.request_id");
    expect(maintenance).toContain('.in("request_id", staleBusinessRequestIds)');
    expect(maintenance).toContain('.in("request_id", staleWorkspaceRequestIds)');
    expect(maintenance).toContain('.from("user_rate_limit_events")');
    expect(maintenance).not.toContain('.in("request_id", staleTaskIds)');
  });

  it("includes the protected background worker used by the agent queue", () => {
    const worker = readFileSync(
      resolve(process.cwd(), "netlify/functions/kaliza-agent-task.mts"),
      "utf8",
    );
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    expect(worker).toContain("KALIZA_WORKER_SECRET");
    expect(worker).toContain("processBusinessAgentRequest");
    expect(agent).toContain("/.netlify/functions/kaliza-agent-task");
  });

  it("enforces universal contribution and paid-only shared intelligence", () => {
    const migration = readFileSync(
      resolve(process.cwd(), "db/migrations/0038_universal_contribution_paid_intelligence_access.sql"),
      "utf8",
    );
    const privateGate = readFileSync(
      resolve(process.cwd(), "db/migrations/0039_private_shared_intelligence_entitlement_lookup.sql"),
      "utf8",
    );
    const paidOnly = readFileSync(
      resolve(process.cwd(), "db/migrations/0040_free_plan_cannot_access_shared_intelligence.sql"),
      "utf8",
    );
    const intelligence = readFileSync(resolve(process.cwd(), "src/features/agent/production-workspace.tsx"), "utf8");
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    const billing = readFileSync(resolve(process.cwd(), "src/lib/admin-billing.functions.ts"), "utf8");
    expect(migration).toContain("kaliza_has_shared_intelligence_access");
    expect(migration).toContain("paid entitled users read published aggregate patterns");
    expect(migration).not.toContain("join public.business_intelligence_preferences");
    expect(migration).toContain("revoke all on public.business_intelligence_preferences from anon, authenticated");
    expect(privateGate).toContain("security definer");
    expect(privateGate).toContain("auth.uid() is not null");
    expect(privateGate).toContain("set search_path = ''");
    expect(paidOnly).toContain("sp.price_minor > 0");
    expect(agent).toContain('name: "get_shared_intelligence"');
    expect(agent).toContain("Premium shared intelligence is available only on an active paid plan");
    expect(agent).toContain('name: "get_shared_intelligence"');
    expect(agent).toContain('["shared_intelligence"] === true');
    expect(billing).toContain("entitlements: { shared_intelligence: data.sharedIntelligence }");
  });

  it("connects the agent to live business profile and document workflows", () => {
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    const workspace = readFileSync(resolve(process.cwd(), "src/features/agent/production-workspace.tsx"), "utf8");
    expect(agent).toContain('name: "update_business_profile"');
    expect(agent).toContain('if (name === "update_business_profile")');
    expect(agent).toContain('name: "review_business_knowledge"');
    expect(agent).toContain('if (name === "review_business_knowledge")');
    expect(agent).toContain("BUSINESS DOCUMENTS");
    expect(agent).toContain('.from("business_artifacts")');
    expect(workspace).toContain("uploadDocument");
    expect(workspace).toContain("retryBusinessArtifact");
    expect(workspace).toContain('.from("business_artifacts")');
    expect(workspace).not.toContain("mockAgentService");
  });

  it("lets agent execution continue through adaptive model and research steps", () => {
    const reservation = readFileSync(
      resolve(process.cwd(), "db/migrations/0041_agent_credit_reservation_extension.sql"),
      "utf8",
    );
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    expect(reservation).toContain("kaliza_extend_ai_reservation");
    expect(reservation).toContain("least(p_requested_credits, available)");
    expect(agent).toContain('while (executionStage !== "final_ready")');
    expect(agent).toContain("p_actual_credits: calculatedCredits");
    expect(agent).not.toContain("maxTokensPerCall");
    expect(agent).not.toContain("max_uses");
    expect(agent).not.toContain("max_total_results");
  });

  it("persists and resumes agent tasks without reserving or replaying completed work", () => {
    const resumeMigration = readFileSync(resolve(process.cwd(), "db/migrations/0046_durable_agent_task_resume.sql"), "utf8");
    const idempotentReservation = readFileSync(resolve(process.cwd(), "db/migrations/0047_idempotent_agent_task_credit_reservation.sql"), "utf8");
    const serializedReservation = readFileSync(resolve(process.cwd(), "db/migrations/0049_serialize_agent_task_credit_reservations.sql"), "utf8");
    const workerRecovery = readFileSync(resolve(process.cwd(), "netlify/functions/kaliza-maintenance.mts"), "utf8");
    const worker = readFileSync(resolve(process.cwd(), "netlify/functions/kaliza-agent-task.mts"), "utf8");
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    const workspace = readFileSync(resolve(process.cwd(), "src/features/agent/production-workspace.tsx"), "utf8");
    expect(resumeMigration).toContain("execution_checkpoint jsonb");
    expect(resumeMigration).toContain("'paused'");
    expect(resumeMigration).toContain("kaliza_queue_agent_task_resume");
    expect(idempotentReservation).toContain("ai_credit_reservations_one_active_task_idx");
    expect(serializedReservation).toContain("pg_advisory_xact_lock");
    expect(agent).toContain("existingTask?.reservation_id");
    expect(agent).toContain("execution_checkpoint: checkpoint");
    expect(agent).toContain("pendingToolCalls");
    expect(agent).toContain("export const resumeBusinessAgentTask");
    expect(agent).toContain("kaliza_queue_agent_task_resume");
    expect(workspace).toContain("resumeBusinessAgentTask");
    expect(workspace).toContain("Continue task");
    expect(workerRecovery).toContain('status: "paused"');
    expect(workerRecovery).toContain('status: "needs_attention"');
    expect(workerRecovery).toContain("active_rate_limit_request_id");
    expect(agent).toContain("rateLimitRequestId");
    expect(worker).toContain("payload.rateLimitRequestId");
    expect(worker).toContain('status: "paused"');
  });


  it("keeps embedding model selection provider-managed and dimension-compatible", () => {
    const profileMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0052_openrouter_embedding_model_registry.sql"),
      "utf8",
    );
    const embeddingResolver = readFileSync(
      resolve(process.cwd(), "src/lib/embeddings.server.ts"),
      "utf8",
    );
    const admin = readFileSync(resolve(process.cwd(), "src/lib/admin.functions.ts"), "utf8");
    const adminRoute = readFileSync(resolve(process.cwd(), "src/routes/admin.settings.tsx"), "utf8");
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    expect(profileMigration).toContain("create table if not exists public.platform_provider_profiles");
    expect(profileMigration).toContain("enable row level security");
    expect(profileMigration).toContain("revoke all on table public.platform_provider_profiles from anon, authenticated");
    expect(profileMigration).toContain("grant all on table public.platform_provider_profiles to service_role");
    expect(profileMigration).toContain("drop column if exists ai_embedding_model");
    expect(embeddingResolver).toContain("/api/v1/embeddings/models");
    expect(embeddingResolver).toContain("catalogModelDimensions(model) === EMBEDDING_DIMENSIONS");
    expect(embeddingResolver).toContain("Existing business memory is protected");
    expect(admin).not.toContain("ai_embedding_model");
    expect(adminRoute).not.toContain("ai_embedding_model");
    expect(adminRoute).not.toContain("embedding-model");
    expect(agent).toContain("getOpenRouterEmbeddingModel(admin)");
    expect(agent).not.toContain("config.ai_embedding_model");
  });

  it("records AI task overages as debt and recovers them from the next AI credit deposit", () => {
    const debtMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0042_ai_credit_debt_rollover.sql"),
      "utf8",
    );
    const agent = readFileSync(resolve(process.cwd(), "src/lib/agent.functions.ts"), "utf8");
    expect(debtMigration).toContain("debt_credits = debt_credits + debt_increment");
    expect(debtMigration).toContain("kaliza_recover_ai_credit_debt");
    expect(debtMigration).toContain("ai-debt-recovery:");
    expect(debtMigration).toContain("debt_credits = debt_credits + debt_increment");
    expect(debtMigration).toContain("p.purpose = 'ai_topup'");
    expect(debtMigration).toContain("p.purpose = 'subscription'");
    expect(agent).toContain("p_actual_credits: calculatedCredits");
    expect(agent).not.toContain("Math.min(calculatedCredits, totalReservedCredits)");
    const negativeBalanceMigration = readFileSync(
      resolve(process.cwd(), "db/migrations/0044_allow_ai_tasks_on_negative_balance.sql"),
      "utf8",
    );
    expect(negativeBalanceMigration).toContain("check (reserved_credits >= 0)");
    expect(negativeBalanceMigration).toContain("reserve_amount := least(p_amount, available)");
    expect(negativeBalanceMigration).not.toContain("outstanding AI credit debt");
    const newTaskGate = readFileSync(
      resolve(process.cwd(), "db/migrations/0045_gate_new_ai_tasks_only.sql"),
      "utf8",
    );
    expect(newTaskGate).toContain("coalesce(acct.debt_credits, 0) > 0 or available <= 0");
    expect(newTaskGate).toContain("new tasks require a positive balance and no outstanding debt");
    expect(newTaskGate).toContain("Existing in-flight tasks do not call this reservation RPC again");
    expect(newTaskGate).toContain("create or replace function public.kaliza_reserve_ai_credits");
    expect(newTaskGate).not.toContain("kaliza_settle_ai_credits");
  });


  it("preserves quoted purchase terms when administrators edit package pricing", () => {
    const pricingMigration = readFileSync(resolve(process.cwd(), "db/migrations/0055_admin_package_pricing_and_purchase_snapshots.sql"), "utf8");
    const packageVersionMigration = readFileSync(resolve(process.cwd(), "db/migrations/0056_version_ai_credit_package_pricing.sql"), "utf8");
    const paymentSnapshotMigration = readFileSync(resolve(process.cwd(), "db/migrations/0057_snapshot_subscription_purchase_terms.sql"), "utf8");
    const fullPackageSnapshotMigration = readFileSync(resolve(process.cwd(), "db/migrations/0058_snapshot_full_subscription_package_terms.sql"), "utf8");
    const payments = readFileSync(resolve(process.cwd(), "src/lib/payments.functions.ts"), "utf8");
    const billingAdmin = readFileSync(resolve(process.cwd(), "src/lib/admin-billing.functions.ts"), "utf8");
    expect(pricingMigration).toContain("image_commitment_min");
    expect(pricingMigration).toContain("billing_period_snapshot");
    expect(packageVersionMigration).toContain("pricing_version");
    expect(payments).toContain("credit_amount: creditAmount");
    expect(payments).toContain("billing_period_snapshot: billingPeriodSnapshot");
    expect(paymentSnapshotMigration).toContain("coalesce(p.credit_amount, sp.included_credits)");
    expect(paymentSnapshotMigration).toContain("coalesce(p.billing_period_snapshot, sp.billing_period)");
    expect(billingAdmin).toContain("export const updateSubscriptionPlan");
    expect(billingAdmin).toContain("export const updateAiCreditPackage");
    expect(billingAdmin).toContain("existing_paid_subscriptions_keep_their_current_period_and_granted_credits");
    expect(fullPackageSnapshotMigration).toContain("subscriptions add column if not exists plan_snapshot");
    expect(fullPackageSnapshotMigration).toContain("plan_snapshot = purchase_plan_snapshot");
  });

  it("keeps portfolio intelligence, package editing and platform settings inside one protected admin console", () => {
    const adminLanding = readFileSync(resolve(process.cwd(), "src/routes/admin.tsx"), "utf8");
    const portfolio = readFileSync(resolve(process.cwd(), "src/routes/admin.insights.tsx"), "utf8");
    const packages = readFileSync(resolve(process.cwd(), "src/routes/admin.packages.tsx"), "utf8");
    const settings = readFileSync(resolve(process.cwd(), "src/routes/admin.settings.tsx"), "utf8");
    const portfolioServer = readFileSync(resolve(process.cwd(), "src/lib/admin-portfolio.functions.ts"), "utf8");
    const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(adminLanding).toContain('createFileRoute("/admin")');
    expect(adminLanding).toContain("AdminInsightsPanel");
    expect(adminLanding).toContain("AdminPackagesPanel");
    expect(adminLanding).toContain("assertAdminRouteAccess");
    expect(portfolio).toContain("getAdminPortfolio");
    expect(portfolio).toContain("Estimated credits to finish");
    expect(packages).toContain("updateSubscriptionPlan");
    expect(packages).toContain("updateAiCreditPackage");
    expect(adminLanding).toContain("getAdminPlatformConfig");
    expect(settings).toContain('redirect({ to: "/admin", hash: "admin-advertising-wallet-policy" })');
    expect(portfolioServer).toContain("campaign_performance");
    expect(portfolioServer).toContain("accountsAtCreditRisk");
    expect(styles).toContain(".account-page");
    expect(styles).toContain(".portfolio-page");
  });

});
