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
      .select("id,code,price_minor,entitlements")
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
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id);
    if (error) throw new Error("Plan intelligence access could not be updated.");
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "subscription_plan_shared_intelligence_changed",
      entity_type: "subscription_plan",
      entity_id: data.id,
      details: { code: plan.code, shared_intelligence: data.enabled },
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
