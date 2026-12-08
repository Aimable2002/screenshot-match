import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

const profileSchema = z.object({
  name: z.string().max(160).optional(),
  business_type: z.string().max(160).optional(),
  location: z.string().max(300).optional(),
  description: z.string().max(5000).optional(),
  products: z.string().max(5000).optional(),
  pricing: z.string().max(5000).optional(),
  target_customers: z.string().max(5000).optional(),
  goals: z.string().max(5000).optional(),
  challenges: z.string().max(5000).optional(),
  brand_preferences: z.string().max(5000).optional(),
  website: z.string().max(1000).optional(),
});
const categories: Record<string, string> = {
  name: "business_identity",
  business_type: "business_identity",
  location: "operating_area",
  description: "business_overview",
  products: "offerings",
  pricing: "pricing",
  target_customers: "target_customers",
  goals: "growth_goals",
  challenges: "growth_challenges",
  brand_preferences: "brand_voice",
  website: "digital_presence",
};
export const seedBusinessKnowledge = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    z
      .object({
        accessToken: z.string().min(20),
        businessId: z.string().uuid(),
        profile: profileSchema,
      })
      .parse(v),
  )
  .handler(async ({ data }) => {
    const client = createClient(
      requiredEnv("KALIZA_SUPABASE_URL"),
      requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: auth, error: authError } = await client.auth.getUser(data.accessToken);
    if (authError || !auth.user) throw new Error("Your session has expired.");
    const admin = getAdminClient();
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", auth.user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    const { data: existing } = await admin
      .from("business_knowledge")
      .select("id")
      .eq("business_id", data.businessId)
      .eq("source_type", "onboarding")
      .eq("source_id", data.businessId)
      .limit(1);
    if (existing?.length) return { ok: true as const, seeded: 0 };
    const records = Object.entries(data.profile)
      .filter(([key, value]) => Boolean(value?.trim()) && categories[key])
      .map(([key, value]) => ({
        business_id: data.businessId,
        created_by: auth.user.id,
        category: categories[key],
        knowledge_key: key,
        value: value!.trim(),
        confidence: 1,
        fact_status: "confirmed",
        source_type: "onboarding",
        source_id: data.businessId,
        version: 1,
      }));
    if (records.length) {
      const { error } = await admin.from("business_knowledge").insert(records);
      if (error)
        throw new Error(
          "Business profile was saved, but its knowledge records could not be initialized.",
        );
    }
    return { ok: true as const, seeded: records.length };
  });
