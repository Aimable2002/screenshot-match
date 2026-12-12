import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { createClient } from "@supabase/supabase-js";
import { fetchOpenRouterImageModels } from "./creatives.server";
import { runMetaTool, centralMetaAccountId } from "./zernio-meta.server";
import { getZernioClient, ensureZernioSystemProfile as ensureZernioSystemProfileServer, createZernioWebhook as createZernioWebhookServer, startZernioSystemFacebookConnection as startZernioSystemFacebookConnectionServer, completeZernioSystemFacebookConnection as completeZernioSystemFacebookConnectionServer, connectZernioSystemMetaAds as connectZernioSystemMetaAdsServer, listZernioSystemAdAccounts as listZernioSystemAdAccountsServer, searchZernioPhoneNumbers as searchZernioPhoneNumbersServer, purchaseZernioPhoneNumber as purchaseZernioPhoneNumberServer } from "./zernio.server";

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

const platformConfigSchema = tokenSchema.extend({
  zernio_system_profile_id: z.string().max(200).nullable(),
  zernio_system_sms_account_id: z.string().max(200).nullable(),
  zernio_system_meta_ad_account_id: z.string().max(200).nullable(),
  zernio_system_facebook_page_id: z.string().max(200).nullable(),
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
  creator_campaigns_enabled: z.boolean(),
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
    if (data.meta_execution_enabled) {
      if (!process.env["ZERNIO_API_KEY"]) throw new Error("Configure the Zernio API key before enabling Meta execution.");
      if (!data.zernio_system_profile_id || !data.zernio_system_meta_ad_account_id || !data.zernio_system_facebook_page_id)
        throw new Error("Configure the Kaliza system Zernio profile, Meta ad account and Facebook Page before enabling Meta execution.");
    }
    if (data.notifications_enabled) {
      if (!process.env["ZERNIO_API_KEY"]) throw new Error("Configure the Zernio API key before enabling SMS notifications.");
      if (!data.zernio_system_sms_account_id) throw new Error("Select an active Zernio SMS sender before enabling SMS notifications.");
    }
    if (data.intelligence_enabled) {
      if (!process.env["ZERNIO_API_KEY"]) throw new Error("Cross-business intelligence requires the Zernio API key to be configured.");
      const { data: zernioHealth, error: healthError } = await admin
        .from("integration_health").select("status,last_success_at")
        .eq("provider", "zernio").maybeSingle();
      if (healthError || zernioHealth?.status !== "healthy" || !zernioHealth.last_success_at)
        throw new Error("Cross-business intelligence requires a successful live Zernio health check before publishing.");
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
        creator_campaigns_enabled: data.creator_campaigns_enabled,
        marketing_fee_rate: data.marketing_fee_rate,
        learning_min_completed_experiments: data.learning_min_completed_experiments,
        learning_min_confidence: data.learning_min_confidence,
        learning_pattern_ttl_days: data.learning_pattern_ttl_days,
      },
    });
    return { ok: true as const };
  });


export const createZernioSystemProfile = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    if (!process.env["ZERNIO_API_KEY"]) throw new Error("Configure ZERNIO_API_KEY before creating the Kaliza system profile.");
    const result = await ensureZernioSystemProfileServer();
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "zernio_system_profile_ensured",
      entity_type: "platform_config",
      details: { profile_id: result.profileId, created: result.created },
    });
    return result;
  });

export const startZernioSystemFacebookConnection = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const base = (process.env["KALIZA_APP_URL"] ?? process.env["URL"] ?? "").replace(/\/+$/, "");
    if (!base.startsWith("https://")) throw new Error("Set KALIZA_APP_URL to Kaliza's public HTTPS origin.");
    const result = await startZernioSystemFacebookConnectionServer(base + "/admin/settings?zernio=facebook-connected");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id, action: "zernio_system_facebook_connection_started",
      entity_type: "platform_config", details: { connection_id: result.id },
    });
    return result;
  });

export const completeZernioSystemFacebookConnection = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const result = await completeZernioSystemFacebookConnectionServer();
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id, action: "zernio_system_facebook_connection_completed",
      entity_type: "platform_config", details: { status: result.connection.status, pages: result.pages.length },
    });
    return result;
  });

export const connectZernioSystemMetaAds = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const result = await connectZernioSystemMetaAdsServer();
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id, action: "zernio_system_metaads_connected",
      entity_type: "platform_config", details: { ad_accounts: result.adAccounts.length },
    });
    return result;
  });

export const listZernioSystemAccounts = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    return listZernioSystemAdAccountsServer();
  });

export const searchZernioSystemPhoneNumbers = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.extend({
    country: z.string().length(2).toUpperCase(),
    numberType: z.enum(["local","mobile","national","toll_free"]).optional(),
    areaCode: z.string().max(10).optional(),
    locality: z.string().max(100).optional(),
    contains: z.string().max(30).optional(),
  }).parse(v))
  .handler(async ({ data }) => {
    await requireAdmin(data.accessToken);
    return searchZernioPhoneNumbersServer(data);
  });

export const purchaseZernioSystemPhoneNumber = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.extend({
    country: z.string().length(2).toUpperCase(),
    phoneNumber: z.string().min(5).max(30),
    numberType: z.enum(["local","mobile","national","toll_free"]).optional(),
    connectWhatsApp: z.boolean(),
    purchaseConfirmed: z.literal(true),
  }).parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: config, error } = await admin.from("platform_config")
      .select("zernio_system_profile_id").eq("id", true).single();
    if (error || !config?.zernio_system_profile_id) throw new Error("Create the Kaliza system Zernio profile first.");
    const result = await purchaseZernioPhoneNumberServer({
      profileId: config.zernio_system_profile_id, country: data.country,
      phoneNumber: data.phoneNumber, numberType: data.numberType,
      connectWhatsApp: data.connectWhatsApp, confirmed: data.purchaseConfirmed,
    });
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id, action: "zernio_phone_number_purchased",
      entity_type: "platform_config", details: { country: data.country, phone_number: data.phoneNumber, connect_whatsapp: data.connectWhatsApp },
    });
    return result;
  });

export const ensureZernioWebhook = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    if (!process.env["ZERNIO_API_KEY"]) throw new Error("Configure ZERNIO_API_KEY before creating the webhook.");
    const base = (process.env["KALIZA_APP_URL"] ?? process.env["URL"] ?? "").replace(/\/+$/, "");
    if (!base.startsWith("https://")) throw new Error("Set KALIZA_APP_URL to Kaliza's public HTTPS origin before registering webhooks.");
    const result = await createZernioWebhookServer({ url: base + "/api/webhooks/zernio" });
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "zernio_webhook_ensured",
      entity_type: "platform_config",
      details: result,
    });
    return result;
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


/** Live, read-only verification of Kaliza's central Zernio Meta configuration. */
export const testZernioMetaConfiguration = createServerFn({ method: "POST" })
  .inputValidator((v) => tokenSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: config, error } = await admin.from("platform_config")
      .select("zernio_system_profile_id,zernio_system_meta_ad_account_id,zernio_system_facebook_page_id")
      .eq("id", true).single();
    if (error || !config?.zernio_system_profile_id || !config.zernio_system_meta_ad_account_id || !config.zernio_system_facebook_page_id)
      throw new Error("Save the central Zernio profile, Meta ad account and Facebook Page IDs before testing.");

    const api = getZernioClient().v2;
    const stages: Array<{ name: string; status: "passed" | "failed"; result?: unknown; error?: string }> = [];
    const checks: Array<{ name: string; run: () => Promise<unknown> }> = [
      {
        name: "Zernio profile access",
        run: () => api.profiles.getProfile({ path: { profileId: config.zernio_system_profile_id! } }),
      },
      {
        name: "Meta ad account access",
        run: () => runMetaTool("meta_ads_get_account", { accountId: centralMetaAccountId() }),
      },
      {
        name: "Facebook Page access",
        run: async () => {
          const result = await api.accounts.listAccounts({
            query: { profileId: config.zernio_system_profile_id!, platform: "facebook", limit: 100 },
          });
          const accounts = result.data ?? [];
          const selected = accounts.find((account) => account.id === config.zernio_system_facebook_page_id);
          if (!selected) throw new Error("The configured Facebook Page is not connected to Kaliza's Zernio system profile.");
          return { selectedPage: selected.name ?? selected.username ?? selected.id, visiblePages: accounts.length };
        },
      },
      {
        name: "Meta Ads account access",
        run: async () => {
          const result = await api.ads.listAdAccounts({
            query: { profileId: config.zernio_system_profile_id!, platform: "facebook" },
          });
          const accounts = result.data ?? [];
          const selected = accounts.find((account) => account.id === config.zernio_system_meta_ad_account_id);
          if (!selected) throw new Error("The configured Meta ad account is not connected to the Kaliza system profile.");
          return { selectedAdAccount: selected.name ?? selected.id, visibleAdAccounts: accounts.length };
        },
      },
    ];
    for (const check of checks) {
      try { stages.push({ name: check.name, status: "passed", result: await check.run() }); }
      catch (error) { stages.push({ name: check.name, status: "failed", error: error instanceof Error ? error.message : "Zernio read failed." }); }
    }
    const passed = stages.filter((stage) => stage.status === "passed").length;
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "zernio_meta_configuration_tested",
      entity_type: "platform_config",
      details: { passed_stages: passed, total_stages: stages.length, stages: stages.map(({ name, status, error: message }) => ({ name, status, error: message })) },
    });
    return { status: passed === stages.length ? "healthy" as const : passed > 0 ? "partial" as const : "failed" as const, stages, testedAt: new Date().toISOString() };
  });
