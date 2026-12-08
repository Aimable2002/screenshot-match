import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

async function getUser(token: string) {
  const client = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  return data.user;
}
export const retryBusinessArtifact = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    z.object({ accessToken: z.string().min(20), artifactId: z.string().uuid() }).parse(v),
  )
  .handler(async ({ data }) => {
    const user = await getUser(data.accessToken);
    const admin = getAdminClient();
    const { data: artifact, error } = await admin
      .from("business_artifacts")
      .select("id,business_id,processing_status")
      .eq("id", data.artifactId)
      .maybeSingle();
    if (error || !artifact) throw new Error("Business document was not found.");
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", artifact.business_id)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("This document does not belong to your business.");
    if (artifact.processing_status !== "failed")
      throw new Error("Only failed document processing can be retried.");
    const { error: updateError } = await admin
      .from("business_artifacts")
      .update({
        processing_status: "pending",
        processing_task_id: null,
        reservation_id: null,
        last_error: null,
      })
      .eq("id", artifact.id)
      .eq("processing_status", "failed");
    if (updateError) throw new Error("The document could not be queued again.");
    return { ok: true as const };
  });
