import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

export const reviewBusinessKnowledge = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    z
      .object({
        accessToken: z.string().min(20),
        businessId: z.string().uuid(),
        knowledgeId: z.string().uuid(),
        status: z.enum(["confirmed", "assumption", "needs_confirmation", "conflicted", "stale"]),
        note: z.string().max(1000).optional(),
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
    const { error: reviewError } = await admin.rpc("kaliza_review_business_knowledge", {
      p_business_id: data.businessId,
      p_knowledge_id: data.knowledgeId,
      p_actor_user_id: auth.user.id,
      p_new_status: data.status,
      p_note: data.note ?? null,
    });
    if (reviewError) {
      console.error("Business knowledge review failed", reviewError);
      throw new Error("Business knowledge review could not be saved. Please try again.");
    }
    return { ok: true as const, status: data.status };
  });
