import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

const auth = z.object({ accessToken: z.string().min(20) });
const planSchema = auth.extend({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional(),
  priceMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  currencyPrecision: z.number().int().min(0).max(8),
  billingPeriod: z.enum(["monthly", "yearly"]),
  includedCredits: z.number().int().min(0),
  sharedIntelligence: z.boolean().default(true),
});
const packageSchema = auth.extend({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional(),
  priceMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  currencyPrecision: z.number().int().min(0).max(8),
  credits: z.number().int().positive(),
});
const activeSchema = auth.extend({
  id: z.string().uuid(),
  active: z.boolean(),
  kind: z.enum(["plan", "package"]),
});

async function requireAdmin(token: string) {
  const authClient = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  const admin = getAdminClient();
  const { data: role } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", data.user.id)
    .eq("role", "admin")
    .maybeSingle();
  if (!role) throw new Error("Administrator access required.");
  return { admin, user: data.user };
}

export const createSubscriptionPlan = createServerFn({ method: "POST" })
  .inputValidator((v) => planSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: plan, error } = await admin
      .from("subscription_plans")
      .insert({
        code: data.code,
        name: data.name,
        description: data.description ?? null,
        price_minor: data.priceMinor,
        currency: data.currency,
        currency_precision: data.currencyPrecision,
        billing_period: data.billingPeriod,
        included_credits: data.includedCredits,
        entitlements: { shared_intelligence: data.sharedIntelligence },
        active: true,
      })
      .select("id,code,name")
      .single();
    if (error || !plan) throw new Error("Subscription plan could not be saved.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "subscription_plan_created",
      entity_type: "subscription_plan",
      entity_id: plan.id,
      details: { code: plan.code, billing_period: data.billingPeriod },
    });
    return plan;
  });


const sharedIntelligenceSchema = auth.extend({
  id: z.string().uuid(),
  enabled: z.boolean(),
});

export const setSubscriptionPlanSharedIntelligence = createServerFn({ method: "POST" })
  .inputValidator((v) => sharedIntelligenceSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: plan, error: readError } = await admin
      .from("subscription_plans")
      .select("id,code,price_minor,entitlements,pricing_version")
      .eq("id", data.id)
      .single();
    if (readError || !plan) throw new Error("Subscription plan could not be loaded.");
    if (data.enabled && Number(plan.price_minor) <= 0)
      throw new Error("Premium shared intelligence can only be enabled for a paid plan.");
    const existing = plan.entitlements && typeof plan.entitlements === "object" && !Array.isArray(plan.entitlements)
      ? plan.entitlements as Record<string, unknown>
      : {};
    const { error } = await admin
      .from("subscription_plans")
      .update({
        entitlements: { ...existing, shared_intelligence: data.enabled },
        pricing_version: Number(plan.pricing_version ?? 1) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id);
    if (error) throw new Error("Plan intelligence access could not be updated.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "subscription_plan_shared_intelligence_changed",
      entity_type: "subscription_plan",
      entity_id: data.id,
      details: { code: plan.code, shared_intelligence: data.enabled, pricing_version: Number(plan.pricing_version ?? 1) + 1 },
    });
    return { ok: true as const };
  });

export const createAiCreditPackage = createServerFn({ method: "POST" })
  .inputValidator((v) => packageSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: pack, error } = await admin
      .from("ai_credit_packages")
      .insert({
        code: data.code,
        name: data.name,
        description: data.description ?? null,
        price_minor: data.priceMinor,
        currency: data.currency,
        currency_precision: data.currencyPrecision,
        credits: data.credits,
        active: true,
      })
      .select("id,code,name,credits")
      .single();
    if (error || !pack) throw new Error("AI credit package could not be saved.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "ai_credit_package_created",
      entity_type: "ai_credit_package",
      entity_id: pack.id,
      details: { code: pack.code, credits: pack.credits },
    });
    return pack;
  });

export const setBillingItemActive = createServerFn({ method: "POST" })
  .inputValidator((v) => activeSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const table = data.kind === "plan" ? "subscription_plans" : "ai_credit_packages";
    const { error } = await admin
      .from(table)
      .update({ active: data.active, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    if (error) throw new Error("Billing item could not be updated.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "billing_item_status_changed",
      entity_type: data.kind,
      entity_id: data.id,
      details: { active: data.active },
    });
    return { ok: true as const };
  });


const editPlanSchema = auth.extend({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(1),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500),
  priceMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  currencyPrecision: z.number().int().min(0).max(8),
  billingPeriod: z.enum(["monthly", "yearly"]),
  includedCredits: z.number().int().min(0),
  imageCommitmentMin: z.number().int().min(0).nullable(),
  imageCommitmentMax: z.number().int().min(0).nullable(),
  videoCommitmentMin: z.number().int().min(0).nullable(),
  videoCommitmentMax: z.number().int().min(0).nullable(),
  sharedIntelligence: z.boolean(),
  publicVisible: z.boolean(),
  videoDurationSeconds: z.number().int().positive().nullable(),
  videoResolution: z.string().trim().max(30).nullable(),
  videoSound: z.boolean().nullable(),
  otherEntitlements: z.record(z.string(), z.json()),
});

export const updateSubscriptionPlan = createServerFn({ method: "POST" })
  .inputValidator((v) => editPlanSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    if (data.imageCommitmentMin !== null && data.imageCommitmentMax !== null && data.imageCommitmentMax < data.imageCommitmentMin)
      throw new Error("Maximum image commitment must be greater than or equal to the minimum.");
    if (data.videoCommitmentMin !== null && data.videoCommitmentMax !== null && data.videoCommitmentMax < data.videoCommitmentMin)
      throw new Error("Maximum video commitment must be greater than or equal to the minimum.");

    const { data: before, error: readError } = await admin
      .from("subscription_plans")
      .select("id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,active,pricing_version,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max")
      .eq("id", data.id)
      .single();
    if (readError || !before) throw new Error("Subscription plan could not be loaded.");
    if (Number(before.pricing_version ?? 1) !== data.expectedVersion)
      throw new Error("This plan was changed by another administrator. Refresh the catalogue and try again.");
    if (data.sharedIntelligence && data.priceMinor <= 0)
      throw new Error("Premium shared intelligence can only be enabled for a paid plan.");

    const entitlements = before.entitlements && typeof before.entitlements === "object" && !Array.isArray(before.entitlements)
      ? before.entitlements as Record<string, unknown>
      : {};
    // Remove a legacy display-only field that the current connection architecture cannot enforce.
    const retainedEntitlements = Object.fromEntries(Object.entries(entitlements).filter(([key]) => key !== "connected_account_allowance"));
    const { data: updated, error } = await admin
      .from("subscription_plans")
      .update({
        name: data.name,
        description: data.description || null,
        price_minor: data.priceMinor,
        currency: data.currency,
        currency_precision: data.currencyPrecision,
        billing_period: data.billingPeriod,
        included_credits: data.includedCredits,
        image_commitment_min: data.imageCommitmentMin,
        image_commitment_max: data.imageCommitmentMax,
        video_commitment_min: data.videoCommitmentMin,
        video_commitment_max: data.videoCommitmentMax,
        entitlements: {
          ...retainedEntitlements, ...data.otherEntitlements,
          shared_intelligence: data.sharedIntelligence, public_visible: data.publicVisible,
          video_duration_seconds: data.videoDurationSeconds, video_resolution: data.videoResolution,
          video_sound: data.videoSound,
        },
        pricing_version: data.expectedVersion + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .eq("pricing_version", data.expectedVersion)
      .select("id,pricing_version")
      .maybeSingle();
    if (error || !updated) throw new Error("The plan could not be updated. Refresh the catalogue and retry.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "subscription_plan_pricing_updated",
      entity_type: "subscription_plan",
      entity_id: data.id,
      details: {
        version: updated.pricing_version,
        entitlements_before: before.entitlements,
        entitlements_after: { ...data.otherEntitlements, shared_intelligence: data.sharedIntelligence, public_visible: data.publicVisible, video_duration_seconds: data.videoDurationSeconds, video_resolution: data.videoResolution, video_sound: data.videoSound },
        before: { name: before.name, description: before.description, price_minor: before.price_minor, currency: before.currency, currency_precision: before.currency_precision, billing_period: before.billing_period, included_credits: before.included_credits, image_commitment_min: before.image_commitment_min, image_commitment_max: before.image_commitment_max, video_commitment_min: before.video_commitment_min, video_commitment_max: before.video_commitment_max },
        after: { name: data.name, description: data.description, price_minor: data.priceMinor, currency: data.currency, currency_precision: data.currencyPrecision, billing_period: data.billingPeriod, included_credits: data.includedCredits, image_commitment_min: data.imageCommitmentMin, image_commitment_max: data.imageCommitmentMax, video_commitment_min: data.videoCommitmentMin, video_commitment_max: data.videoCommitmentMax },
        existing_paid_subscriptions_keep_their_current_period_and_granted_credits: true,
        pending_checkout_uses_payment_intent_snapshot: true,
      },
    });
    return updated;
  });

const editPackageSchema = auth.extend({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(1),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500),
  priceMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  currencyPrecision: z.number().int().min(0).max(8),
  credits: z.number().int().positive(),
});

export const updateAiCreditPackage = createServerFn({ method: "POST" })
  .inputValidator((v) => editPackageSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: before, error: readError } = await admin
      .from("ai_credit_packages")
      .select("id,code,name,description,price_minor,currency,currency_precision,credits,active,pricing_version")
      .eq("id", data.id)
      .single();
    if (readError || !before) throw new Error("AI credit package could not be loaded.");
    if (Number(before.pricing_version ?? 1) !== data.expectedVersion)
      throw new Error("This package was changed by another administrator. Refresh the catalogue and try again.");
    const { data: updated, error } = await admin
      .from("ai_credit_packages")
      .update({
        name: data.name,
        description: data.description || null,
        price_minor: data.priceMinor,
        currency: data.currency,
        currency_precision: data.currencyPrecision,
        credits: data.credits,
        pricing_version: data.expectedVersion + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .eq("pricing_version", data.expectedVersion)
      .select("id,pricing_version")
      .maybeSingle();
    if (error || !updated) throw new Error("The credit package could not be updated. Refresh the catalogue and retry.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "ai_credit_package_pricing_updated",
      entity_type: "ai_credit_package",
      entity_id: data.id,
      details: {
        version: updated.pricing_version,
        before: { name: before.name, description: before.description, price_minor: before.price_minor, currency: before.currency, currency_precision: before.currency_precision, credits: before.credits },
        after: { name: data.name, description: data.description, price_minor: data.priceMinor, currency: data.currency, currency_precision: data.currencyPrecision, credits: data.credits },
        already_created_payment_intents_keep_their_purchase_snapshot: true,
      },
    });
    return updated;
  });


export const getAdminBillingCatalogue = createServerFn({ method: "POST" })
  .inputValidator((v) => auth.parse(v))
  .handler(async ({ data }) => {
    const { admin } = await requireAdmin(data.accessToken);
    const [plans, packages, config] = await Promise.all([
      admin.from("subscription_plans")
        .select("id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,active,pricing_version,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max")
        .order("sort_order").limit(200),
      admin.from("ai_credit_packages")
        .select("id,code,name,description,price_minor,currency,currency_precision,credits,active,pricing_version")
        .order("sort_order").limit(200),
      admin.from("platform_config").select("currency,currency_precision").eq("id", true).single(),
    ]);
    if (plans.error || packages.error || config.error)
      throw new Error("Administrator billing catalogue could not be loaded.");
    return { plans: plans.data ?? [], packages: packages.data ?? [], config: config.data };
  });


