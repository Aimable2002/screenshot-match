import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

const schema = z.object({ accessToken: z.string().min(20), businessId: z.string().uuid() });
const writeSchema = schema.extend({
  category: z.string().trim().min(1).max(80),
  key: z.string().trim().min(1).max(120),
  value: z.unknown(),
  confidence: z.number().min(0).max(1).default(1),
  factStatus: z.enum(["confirmed", "assumption", "needs_confirmation"]).default("confirmed"),
  sourceType: z
    .enum(["conversation", "onboarding", "owner_correction", "system"])
    .default("owner_correction"),
  sourceId: z.string().max(200).optional(),
});

async function owner(token: string, businessId: string) {
  const auth = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  const admin = getAdminClient();
  const { data: business } = await admin
    .from("businesses")
    .select("id")
    .eq("id", businessId)
    .eq("owner_id", data.user.id)
    .maybeSingle();
  if (!business) throw new Error("Business access denied.");
  return { user: data.user, admin };
}

export const readBusinessKnowledge = createServerFn({ method: "POST" })
  .inputValidator((v) => schema.parse(v))
  .handler(async ({ data }) => {
    const { admin } = await owner(data.accessToken, data.businessId);
    const { data: knowledge, error } = await admin
      .from("business_knowledge")
      .select(
        "id,category,knowledge_key,value,confidence,fact_status,source_type,source_id,version,created_at,updated_at",
      )
      .eq("business_id", data.businessId)
      .order("updated_at", { ascending: false })
      .limit(250);
    if (error) throw new Error("Business knowledge could not be loaded.");
    return knowledge ?? [];
  });

export const saveBusinessKnowledge = createServerFn({ method: "POST" })
  .inputValidator((v) => writeSchema.parse(v))
  .handler(async ({ data }) => {
    const { user, admin } = await owner(data.accessToken, data.businessId);
    const { data: previous } = await admin
      .from("business_knowledge")
      .select("id,version")
      .eq("business_id", data.businessId)
      .eq("category", data.category)
      .eq("knowledge_key", data.key)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { data: record, error } = await admin
      .from("business_knowledge")
      .insert({
        business_id: data.businessId,
        created_by: user.id,
        category: data.category,
        knowledge_key: data.key,
        value: data.value,
        confidence: data.confidence,
        fact_status: data.factStatus,
        source_type: data.sourceType,
        source_id: data.sourceId ?? null,
        version: (previous?.version ?? 0) + 1,
        supersedes_id: previous?.id ?? null,
      })
      .select("id,version")
      .single();
    if (error || !record) throw new Error("Knowledge could not be saved.");
    return record;
  });
