import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv, requestId } from "./provider-http.server";
import { createClient } from "@supabase/supabase-js";
import { fetchOpenRouterImageModels } from "./creatives.server";
import { runMetaTool, centralMetaAccountId } from "./superclerk.server";

const tokenSchema = z.object({ accessToken: z.string().min(20) });
export async function requireAdmin(accessToken: string) {
  const client = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.getUser(accessToken);
  if (error || !data.user) throw new Error("Your session has expired.");
  const admin = getAdminClient();
  const { data: role } = await admin
    .from("user_roles")
    .select("user_id")
    .eq("user_id", data.user.id)
    .eq("role", "admin")
    .maybeSingle();
  if (!role) throw new Error("Administrator access required.");
  return { admin, user: data.user };
}


export const assertAdminRouteAccess = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    return { authorized: true as const };
  });

export const getAdminOperations = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin } = await requireAdmin(data.accessToken);
    const [health, tasks, usage, audit, withdrawals, artifacts, payments, campaigns] =
      await Promise.all([
        admin.from("integration_health").select("*").order("provider"),
        admin
          .from("agent_tasks")
          .select(
            "id,business_id,user_id,status,input_text,result_text,actual_credits,provider_cost_usd,provider_usage_details,error_code,created_at,completed_at,businesses(name)",
          )
          .order("created_at", { ascending: false })
          .limit(12),
        admin
          .from("ai_usage_events")
          .select(
            "id,business_id,user_id,provider_model,input_tokens,output_tokens,provider_cost_usd,retail_value_usd,credits_charged,metadata,created_at,task_type",
          )
          .order("created_at", { ascending: false })
          .limit(20),
        admin
          .from("admin_audit_log")
          .select("id,actor_user_id,action,entity_type,entity_id,details,created_at")
          .order("created_at", { ascending: false })
          .limit(20),
        admin
          .from("withdrawal_requests")
          .select("id,business_id,user_id,requested_minor,approved_minor,currency,status,requested_at,admin_note,payout_reference,customer_message,businesses(name)")
          .in("status", ["reconciling", "requested", "approved", "processing"])
          .order("requested_at", { ascending: true })
          .limit(50),
        admin
          .from("business_artifacts")
          .select(
            "id,business_id,uploaded_by,file_name,processing_status,provider_cost_usd,credits_charged,provider_usage_details,last_error,created_at,businesses(name)",
          )
          .order("created_at", { ascending: false })
          .limit(12),
        admin
          .from("payment_intents")
          .select(
            "id,user_id,business_id,purpose,amount_minor,currency,currency_precision,status,provider_version,provider_status,provider_order_id,provider_charge_id,reference,created_at,updated_at,businesses(name)",
          )
          .in("status", ["pending", "processing"])
          .order("created_at", { ascending: false })
          .limit(50),
        admin
          .from("campaigns")
          .select(
            "id,business_id,created_by,name,status,pause_reason,provider_campaign_id,provider_data,created_at,businesses(name)",
          )
          .eq("status", "pending_approval")
          .order("created_at", { ascending: false })
          .limit(30),
      ]);
    for (const result of [health, tasks, usage, audit, withdrawals, artifacts, payments, campaigns])
      if (result.error) throw new Error("Administrator operations data could not be loaded.");
    return {
      health: health.data ?? [],
      tasks: tasks.data ?? [],
      usage: usage.data ?? [],
      audit: audit.data ?? [],
      withdrawals: withdrawals.data ?? [],
      artifacts: artifacts.data ?? [],
      payments: payments.data ?? [],
      campaigns: campaigns.data ?? [],
    };
  });

export const listAdminUsers = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin } = await requireAdmin(data.accessToken);
    const { data: authData, error: authError } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 100,
    });
    if (authError) throw new Error("User directory could not be loaded.");
    const users = authData.users ?? [];
    const ids = users.map((user) => user.id);
    if (!ids.length) return [];
    const [roles, businesses] = await Promise.all([
      admin.from("user_roles").select("user_id,role").in("user_id", ids),
      admin.from("businesses").select("id,owner_id,name").in("owner_id", ids),
    ]);
    if (roles.error || businesses.error)
      throw new Error("User roles or business memberships could not be loaded.");
    return users.map((user) => {
      const userRoles = (roles.data ?? [])
        .filter((item) => item.user_id === user.id)
        .map((item) => item.role);
      const owned = (businesses.data ?? []).filter((item) => item.owner_id === user.id);
      return {
        id: user.id,
        email: user.email ?? "",
        createdAt: user.created_at,
        lastSignInAt: user.last_sign_in_at ?? null,
        role: userRoles.includes("admin") ? "admin" : "user",
        businesses: owned.map((item) => ({ id: item.id, name: item.name })),
      };
    });
  });

export const updateAdminUserRole = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    tokenSchema
      .extend({ targetUserId: z.string().uuid(), role: z.enum(["user", "admin"]) })
      .parse(v),
  )
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    if (data.role === "user") {
      const { count, error: countError } = await admin
        .from("user_roles")
        .select("id", { count: "exact", head: true })
        .eq("role", "admin");
      if (countError) throw new Error("Administrator role count could not be verified.");
      const { data: target } = await admin
        .from("user_roles")
        .select("id")
        .eq("user_id", data.targetUserId)
        .eq("role", "admin")
        .maybeSingle();
      if (target && Number(count ?? 0) <= 1)
        throw new Error("The last administrator cannot be demoted.");
      const { error: deleteError } = await admin
        .from("user_roles")
        .delete()
        .eq("user_id", data.targetUserId)
        .eq("role", "admin");
      if (deleteError) throw new Error("Administrator role could not be removed.");
      await admin
        .from("user_roles")
        .upsert(
          { user_id: data.targetUserId, role: "user" },
          { onConflict: "user_id,role", ignoreDuplicates: true },
        );
    } else {
      const { data: target, error: targetError } = await admin.auth.admin.getUserById(
        data.targetUserId,
      );
      if (targetError || !target.user) throw new Error("Target user was not found.");
      const { error } = await admin.from("user_roles").upsert(
        [
          { user_id: data.targetUserId, role: "user" },
          { user_id: data.targetUserId, role: "admin" },
        ],
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
      if (error) throw new Error("Administrator role could not be assigned.");
    }
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "user_role_changed",
      entity_type: "user",
      entity_id: data.targetUserId,
      details: { new_role: data.role },
    });
    return { ok: true as const };
  });

export const saveSuperclerkMetaConnection = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.extend({
    connectionId: z.string().max(200).nullable(),
  }).parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    if (data.connectionId) {
      const response = await fetch("https://api.superclerk.com/v1/connections?limit=50", {
        headers: {
          Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error("Superclerk connections could not be verified.");
      const payload = await response.json() as { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
      const ready = (payload.items ?? payload.data ?? []).some((item) =>
        String(item["id"] ?? "") === data.connectionId &&
        ["meta-ads", "meta_ads"].includes(String(item["appID"] ?? item["app_id"])) &&
        String(item["status"] ?? "").toLowerCase() === "ready"
      );
      if (!ready) throw new Error("Choose a ready Meta Ads connection that is still available in Superclerk.");
    }
    const { error } = await admin.from("platform_config")
      .update({ superclerk_meta_connection_id: data.connectionId, updated_at: new Date().toISOString() })
      .eq("id", true);
    if (error) throw new Error("The central Meta connection could not be saved.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "superclerk_meta_connection_selected",
      entity_type: "platform_config",
      details: { connection_id: data.connectionId },
    });
    return { ok: true as const };
  });

export const createSuperclerkFacebookPageConnectLink = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    const response = await fetch("https://api.superclerk.com/v1/connect/links", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ appID: "facebook-page" }),
      signal: AbortSignal.timeout(20000),
    });
    const payload = await response.json().catch(() => ({})) as { url?: unknown; message?: unknown; error?: unknown };
    if (!response.ok) {
      const detail = typeof payload.message === "string" ? payload.message : typeof payload.error === "string" ? payload.error : `HTTP ${response.status}`;
      throw new Error(`Superclerk could not create a Facebook Page connect link: ${detail}`);
    }
    if (typeof payload.url !== "string" || !payload.url.startsWith("https://"))
      throw new Error("Superclerk returned an invalid Facebook Page connect link.");
    return { url: payload.url };
  });

export const createSuperclerkMetaConnectLink = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    const admin = getAdminClient();
    const { data: config, error: configError } = await admin
      .from("platform_config")
      .select("superclerk_meta_connection_id,superclerk_facebook_page_connection_id")
      .eq("id", true)
      .single();
    if (configError || !config?.superclerk_meta_connection_id)
      throw new Error("Select and save the central Meta Ads connection before reconnecting permissions.");
    const response = await fetch("https://api.superclerk.com/v1/connect/links", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ connectionID: config.superclerk_meta_connection_id }),
      signal: AbortSignal.timeout(20000),
    });
    const payload = await response.json().catch(() => ({})) as { url?: unknown; message?: unknown; error?: unknown };
    if (!response.ok) {
      const detail = typeof payload.message === "string" ? payload.message : typeof payload.error === "string" ? payload.error : `HTTP ${response.status}`;
      throw new Error(`Superclerk could not create a Meta connect link: ${detail}`);
    }
    if (typeof payload.url !== "string" || !payload.url.startsWith("https://"))
      throw new Error("Superclerk returned an invalid Meta connect link.");
    return { url: payload.url };
  });

export const listSuperclerkMetaConnections = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    const response = await fetch("https://api.superclerk.com/v1/connections?limit=50", {
      headers: {
        Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`Superclerk connection list failed (${response.status}).`);
    const payload = await response.json() as {
      items?: Array<Record<string, unknown>>;
      data?: Array<Record<string, unknown>>;
    };
    return (payload.items ?? payload.data ?? [])
      .filter((item) =>
        ["meta-ads", "meta_ads"].includes(String(item["appID"] ?? item["app_id"])) &&
        typeof item["id"] === "string"
      )
      .map((item) => ({
        id: String(item["id"]),
        status: String(item["status"] ?? "unknown").toLowerCase(),
        label: String(item["label"] ?? item["name"] ?? item["id"]),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

export const listSuperclerkFacebookPageConnections = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    const response = await fetch("https://api.superclerk.com/v1/connections?limit=50", {
      headers: { Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`Superclerk connection list failed (${response.status}).`);
    const payload = await response.json() as { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
    return (payload.items ?? payload.data ?? []).filter((item) =>
      ["facebook-page", "facebook_page"].includes(String(item["appID"] ?? item["app_id"])) && typeof item["id"] === "string"
    ).map((item) => ({
      id: String(item["id"]), status: String(item["status"] ?? "unknown").toLowerCase(),
      label: String(item["label"] ?? item["name"] ?? item["id"]),
    })).sort((a, b) => a.label.localeCompare(b.label));
  });

export const saveSuperclerkFacebookPageConnection = createServerFn({ method: "POST" })
  .inputValidator(tokenSchema.extend({ connectionId: z.string().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const response = await fetch("https://api.superclerk.com/v1/connections?limit=50", {
      headers: { Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`Superclerk connection list failed (${response.status}).`);
    const payload = await response.json() as { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
    const match = (payload.items ?? payload.data ?? []).find((item) =>
      item["id"] === data.connectionId &&
      ["facebook-page", "facebook_page"].includes(String(item["appID"] ?? item["app_id"])) &&
      String(item["status"]).toLowerCase() === "ready"
    );
    if (!match) throw new Error("Choose a ready Facebook Page connection.");
    const { error } = await admin.from("platform_config").update({ superclerk_facebook_page_connection_id: data.connectionId }).eq("id", true);
    if (error) throw new Error("Could not save the selected Facebook Page connection.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id, action: "superclerk_facebook_page_connection_selected",
      entity_type: "platform_config", details: { connection_id: data.connectionId },
    });
    return { saved: true as const, connectionId: data.connectionId };
  });

const platformConfigSchema = tokenSchema.extend({
  superclerk_meta_connection_id: z.string().max(200).nullable(),
  marketing_fee_rate: z.number().min(0).max(0.9999),
  min_deposit_minor: z.number().int().positive(),
  min_active_balance_minor: z.number().int().nonnegative(),
  daily_free_ai_credits: z.number().int().nonnegative(),
  ai_credit_value_usd: z.number().positive(),
  ai_retail_markup: z.number().min(1),
  subscription_credit_rollover_enabled: z.boolean(),
  ai_memory_recent_facts_limit: z.number().int().min(1).max(100),
  ai_memory_semantic_matches: z.number().int().min(1).max(50),
  ai_memory_backfill_per_task: z.number().int().min(0).max(10),
  agent_max_tool_calls_per_task: z.number().int().min(1).max(12),
  agent_max_conversation_messages: z.number().int().min(5).max(100),
  agent_max_requests_per_business_per_hour: z.number().int().min(1).max(1000),
  agent_max_concurrent_tasks_per_business: z.number().int().min(1).max(50),
  business_artifact_max_size_bytes: z.number().int().min(1048576).max(20971520),
  business_artifact_max_text_chars: z.number().int().min(1000).max(250000),
  business_artifact_embedding_max_chars: z.number().int().min(1000).max(50000),
  business_memory_retention_days: z.number().int().min(0).max(3650),
  ai_max_reservation_credits: z.number().int().positive(),
  ai_task_max_tokens: z.number().int().min(128).max(32000),
  server_timezone: z.string().min(1),
  campaign_default_duration_days: z.number().int().min(1).max(90),
  campaign_optimizer_default_lookback_days: z.number().int().min(1).max(30),
  campaign_optimizer_default_min_clicks: z.number().int().positive(),
  campaign_optimizer_default_max_frequency: z.number().gt(1),
  campaign_optimizer_default_cooldown_hours: z.number().int().min(1).max(168),
  campaign_optimizer_default_min_results: z.number().int().positive(),
  meta_sync_interval_minutes: z.number().int().min(5).max(1440),
  campaign_agent_monitor_interval_hours: z.number().int().min(1).max(168),
  meta_currency_minor_unit_factor: z.number().int().positive(),
  image_default_model: z.string().min(3).nullable(),
  image_generation_max_reservation_credits: z.number().int().positive(),
  video_generation_max_reservation_credits: z.number().int().positive(),
  ai_artifact_max_reservation_credits: z.number().int().positive(),
  video_default_model: z.string().nullable(),
  video_default_duration_seconds: z.number().int().min(1).max(300),
  video_default_resolution: z.string().min(1),
  video_default_aspect_ratio: z.string().min(1),
  video_generate_audio: z.boolean(),
  agent_enabled: z.boolean(),
  payments_enabled: z.boolean(),
  meta_execution_enabled: z.boolean(),
  notifications_enabled: z.boolean(),
  intelligence_enabled: z.boolean(),
  intelligence_min_businesses: z.number().int().min(3).max(1000),
  intelligence_min_campaign_days: z.number().int().min(1).max(365),
  intelligence_lookback_days: z.number().int().min(7).max(730),
  intelligence_pattern_ttl_days: z.number().int().min(1).max(180),
  learning_min_completed_experiments: z.number().int().min(2).max(100),
  learning_min_confidence: z.number().min(0.5).max(1),
  learning_pattern_ttl_days: z.number().int().min(7).max(730),
});
export const savePlatformConfig = createServerFn({ method: "POST" })
  .inputValidator((v) => platformConfigSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: data.server_timezone });
    } catch {
      throw new Error("The server reset timezone is invalid.");
    }
    if (data.image_default_model && process.env["OPENROUTER_API_KEY"]) {
      const models = await fetchOpenRouterImageModels();
      if (!models.some((model) => model["id"] === data.image_default_model))
        throw new Error("Choose an image model currently available through OpenRouter.");
    }
    if (data.payments_enabled && (!process.env["FLUTTERWAVE_CLIENT_ID"] || !process.env["FLUTTERWAVE_CLIENT_SECRET"]))
      throw new Error("Configure Flutterwave credentials before enabling payments.");
    if (data.superclerk_meta_connection_id) {
      if (!process.env["SUPERCLERK_API_KEY"])
        throw new Error("Configure the Superclerk API key before selecting a Meta connection.");
      const response = await fetch("https://api.superclerk.com/v1/connections?limit=50", {
        headers: {
          Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error("Superclerk connections could not be verified.");
      const payload = await response.json() as {
        items?: Array<Record<string, unknown>>;
        data?: Array<Record<string, unknown>>;
      };
      const ready = (payload.items ?? payload.data ?? []).some((item) =>
        String(item["id"] ?? "") === data.superclerk_meta_connection_id &&
        ["meta-ads", "meta_ads"].includes(String(item["appID"] ?? item["app_id"])) &&
        String(item["status"] ?? "").toLowerCase() === "ready"
      );
      if (!ready) throw new Error("Choose a ready Meta Ads connection that is still available in Superclerk.");
    }
    if (data.meta_execution_enabled && !process.env["SUPERCLERK_API_KEY"])
      throw new Error("Configure the Superclerk API key before enabling Meta execution.");
    if (data.notifications_enabled && !process.env["BIRD_API_KEY"])
      throw new Error("Configure the Bird API key before enabling SMS notifications.");
    if (data.intelligence_enabled) {
      if (!process.env["SUPERCLERK_API_KEY"])
        throw new Error("Cross-business intelligence requires the Superclerk API key to be configured.");
      const { data: superclerkHealth, error: healthError } = await admin
        .from("integration_health")
        .select("status,last_success_at")
        .eq("provider", "superclerk")
        .maybeSingle();
      if (healthError || superclerkHealth?.status !== "healthy" || !superclerkHealth.last_success_at)
        throw new Error("Cross-business intelligence requires a successful live Superclerk health check before publishing.");
    }
    const { error: bucketError } = await admin.storage.updateBucket("business-artifacts", {
      public: false,
      fileSizeLimit: data.business_artifact_max_size_bytes,
      allowedMimeTypes: [
        "application/pdf",
        "text/plain",
        "text/markdown",
        "text/csv",
        "application/json",
        "image/png",
        "image/jpeg",
        "image/webp",
      ],
    });
    if (bucketError) throw new Error("The business document storage limit could not be updated.");
    const { accessToken, ...config } = data;
    const { error } = await admin
      .from("platform_config")
      .update({ ...config, updated_at: new Date().toISOString() })
      .eq("id", true);
    if (error) throw new Error("Platform configuration could not be saved.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "platform_config_updated",
      entity_type: "platform_config",
      details: {
        agent_enabled: data.agent_enabled,
        payments_enabled: data.payments_enabled,
        meta_execution_enabled: data.meta_execution_enabled,
        notifications_enabled: data.notifications_enabled,
        marketing_fee_rate: data.marketing_fee_rate,
        learning_min_completed_experiments: data.learning_min_completed_experiments,
        learning_min_confidence: data.learning_min_confidence,
        learning_pattern_ttl_days: data.learning_pattern_ttl_days,
      },
    });
    return { ok: true as const };
  });


export const getAdminPlatformConfig = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin } = await requireAdmin(data.accessToken);
    const { data: config, error } = await admin
      .from("platform_config")
      .select("*")
      .eq("id", true)
      .single();
    if (error || !config) throw new Error("Platform configuration could not be loaded.");
    return config;
  });


export const refreshIntelligencePatterns = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: policy, error: policyError } = await admin
      .from("platform_config")
      .select("intelligence_enabled")
      .eq("id", true)
      .single();
    if (policyError || !policy?.intelligence_enabled)
      throw new Error("Shared intelligence is disabled in Admin settings.");
    const { data: refreshed, error } = await admin.rpc("refresh_intelligence_patterns");
    if (error) throw new Error("Aggregate intelligence refresh failed.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "intelligence_patterns_refreshed",
      entity_type: "intelligence_patterns",
      details: { refreshed_patterns: Number(refreshed ?? 0) },
    });
    return { refreshed: Number(refreshed ?? 0) };
  });


/** Live, read-only verification of the selected central Meta connection. */
export const testSuperclerkMetaConnection = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: config, error: configError } = await admin
      .from("platform_config")
      .select("superclerk_meta_connection_id,superclerk_facebook_page_connection_id")
      .eq("id", true)
      .single();
    if (configError || !config?.superclerk_meta_connection_id)
      throw new Error("Select and save the central Meta Ads connection before testing it.");

    const stages: Array<{ name: string; status: "passed" | "failed"; result?: any; error?: string | undefined }> = [];
    for (const stage of [
      {
        name: "Ad account access",
        run: () => runMetaTool("meta_ads_get_account", { accountId: centralMetaAccountId() }),
      },
      {
        name: "Facebook Page access",
        run: async () => {
          const connectionsResponse = await fetch("https://api.superclerk.com/v1/connections?limit=50", {
            headers: { Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`, Accept: "application/json" },
            signal: AbortSignal.timeout(20000),
          });
          const connectionsPayload = await connectionsResponse.json().catch(() => ({})) as {
            items?: Array<{ id?: string; appID?: string; app_id?: string; status?: string; label?: string }>;
            data?: Array<{ id?: string; appID?: string; app_id?: string; status?: string; label?: string }>;
          };
          if (!connectionsResponse.ok) throw new Error(`Could not list Superclerk connections (HTTP ${connectionsResponse.status}).`);
          const pageConnections = (connectionsPayload.items ?? connectionsPayload.data ?? []).filter((item) =>
            ["facebook-page", "facebook_page"].includes(String(item.appID ?? item.app_id)) && item.status === "ready" && typeof item.id === "string",
          );
          if (pageConnections.length === 0) {
            throw new Error("No ready Facebook Page connection exists yet. Connect the same Facebook profile using the separate Facebook Page connection in this panel; the Meta Ads connection alone cannot list every Page.");
          }
          const connectionID = config.superclerk_facebook_page_connection_id;
          if (!connectionID) throw new Error("Select and save one Facebook Page connection in Admin before testing Page access.");
          if (!pageConnections.some((item) => item.id === connectionID)) throw new Error("The saved Facebook Page connection is no longer ready. Refresh and select a ready connection.");
          const response = await fetch("https://api.superclerk.com/v1/tools/runs", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
              Accept: "application/json",
              "Content-Type": "application/json",
              "Idempotency-Key": requestId(),
              Prefer: "wait=25",
            },
            body: JSON.stringify({ toolID: "facebook_page_list_pages", connectionID, input: { limit: 100 } }),
            signal: AbortSignal.timeout(30000),
          });
          const run = await response.json().catch(() => ({})) as {
            status?: string;
            output?: { pages?: Array<{ pageId?: string; name?: string; tasks?: string[] }> };
            error?: { message?: string; kind?: string };
          };
          if (!response.ok || run.status !== "completed") {
            throw new Error(run.error?.message ?? `Facebook Page listing failed (HTTP ${response.status}, ${run.status ?? "unknown"}).`);
          }
          const pages = run.output?.pages ?? [];
          const usable = pages.filter((page) => Array.isArray(page.tasks) && page.tasks.some((task) => ["ADVERTISE", "MANAGE"].includes(task)));
          if (usable.length === 0) throw new Error(pages.length
            ? "Facebook returned Pages, but none has ADVERTISE or MANAGE access."
            : "The connected Facebook profile returned no Pages. Check that this profile has Page access and that the Page is assigned to it in Meta Business Suite.");
          return { connectionLabel: pageConnections.find((item) => item.id === connectionID)?.label, pages: usable, totalPagesVisible: pages.length };
        },
      },
      {
        name: "Ad account discovery",
        run: () => runMetaTool("meta_ads_list_accounts", {}),
      },
    ]) {
      try {
        const result = await stage.run();
        stages.push({ name: stage.name, status: "passed", result });
      } catch (error) {
        stages.push({
          name: stage.name,
          status: "failed",
          error: error instanceof Error ? error.message : "Provider read failed.",
        });
      }
    }
    const passed = stages.filter((stage) => stage.status === "passed").length;
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "superclerk_meta_connection_tested",
      entity_type: "platform_config",
      details: {
        connection_id: config.superclerk_meta_connection_id,
        passed_stages: passed,
        total_stages: stages.length,
        stages: stages.map(({ name, status, error }) => ({ name, status, error })),
      },
    });
    return {
      connectionId: config.superclerk_meta_connection_id,
      status: passed === stages.length ? "healthy" as const : passed > 0 ? "partial" as const : "failed" as const,
      stages,
      testedAt: new Date().toISOString(),
    };
  });
