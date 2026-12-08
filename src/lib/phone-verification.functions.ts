import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { createBirdVerification, checkBirdVerification } from "./bird.server";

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
async function recordBirdHealth(
  admin: ReturnType<typeof getAdminClient>,
  status: "healthy" | "degraded",
  message?: string,
) {
  try {
    await admin.from("integration_health").upsert({
      provider: "bird",
      status,
      last_checked_at: new Date().toISOString(),
      ...(status === "healthy"
        ? { last_success_at: new Date().toISOString(), last_error_code: null, metadata: {} }
        : {
            last_error_code: "bird_phone_verification_failed",
            metadata: { message: (message ?? "SMS verification failed").slice(0, 500) },
          }),
    });
  } catch (error) {
    console.error("Bird health update failed", error);
  }
}

export const startPhoneVerification = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    z
      .object({ accessToken: z.string().min(20), phone: z.string().regex(/^\+[1-9]\d{7,14}$/) })
      .parse(v),
  )
  .handler(async ({ data }) => {
    if (process.env["KALIZA_NOTIFICATIONS_ENABLED"] !== "true")
      throw new Error("Bird notifications are disabled by deployment configuration.");
    const user = await getUser(data.accessToken);
    const admin = getAdminClient();
    const { data: config } = await admin
      .from("platform_config")
      .select("notifications_enabled")
      .eq("id", true)
      .single();
    if (!config?.notifications_enabled)
      throw new Error("SMS notifications are disabled by an administrator.");
    const { data: existingUser } = await admin.auth.admin.getUserById(user.id);
    if (existingUser.user?.phone === data.phone && existingUser.user.phone_confirmed_at)
      return { ok: true as const, alreadyVerified: true };
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { data: recent } = await admin
      .from("phone_verification_challenges")
      .select("id")
      .eq("user_id", user.id)
      .is("consumed_at", null)
      .gte("created_at", oneMinuteAgo)
      .limit(1)
      .maybeSingle();
    if (recent)
      throw new Error("Wait at least one minute before requesting another verification code.");
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count } = await admin
      .from("phone_verification_challenges")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .gte("created_at", oneDayAgo);
    if (Number(count ?? 0) >= 5)
      throw new Error("You have reached the daily phone verification limit.");
    const challengeId = crypto.randomUUID();
    const { error: insertError } = await admin.from("phone_verification_challenges").insert({
      id: challengeId,
      user_id: user.id,
      phone_e164: data.phone,
      code_hash: "bird-managed",
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    if (insertError) throw new Error("Phone verification could not be initialized.");
    try {
      const verification = await createBirdVerification(data.phone, "phone-verification:" + challengeId);
      if (verification.status !== "pending") throw new Error("Bird did not queue an SMS verification.");
      const providerExpiry = typeof verification.expires_at === "string" ? new Date(verification.expires_at) : null;
      const expiresAt = providerExpiry && Number.isFinite(providerExpiry.getTime())
        ? providerExpiry
        : new Date(Date.now() + 10 * 60_000);
      await admin.from("phone_verification_challenges").update({ expires_at: expiresAt.toISOString() }).eq("id", challengeId);
      await recordBirdHealth(admin, "healthy");
      return { ok: true as const, challengeId, expiresInSeconds: Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Bird could not send the verification code.";
      await admin.from("phone_verification_challenges").update({ consumed_at: new Date().toISOString() }).eq("id", challengeId);
      await recordBirdHealth(admin, "degraded", message);
      throw new Error("Bird could not send the verification code. Check the number and try again.");
    }
  });

export const verifyPhoneNumber = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    z
      .object({
        accessToken: z.string().min(20),
        challengeId: z.string().uuid(),
        code: z.string().regex(/^\d{6}$/),
      })
      .parse(v),
  )
  .handler(async ({ data }) => {
    const user = await getUser(data.accessToken);
    const admin = getAdminClient();
    const { data: challenge, error } = await admin
      .from("phone_verification_challenges")
      .select("*")
      .eq("id", data.challengeId)
      .eq("user_id", user.id)
      .is("consumed_at", null)
      .maybeSingle();
    if (error || !challenge)
      throw new Error("This verification request is no longer available. Request a new code.");
    if (new Date(challenge.expires_at).getTime() <= Date.now())
      throw new Error("This verification code has expired. Request a new one.");
    if (Number(challenge.attempts) >= 5)
      throw new Error("Too many incorrect codes. Request a new verification code.");
    const verification = await checkBirdVerification(challenge.phone_e164, data.code, challenge.id);
    if (!verification.success) {
      await admin
        .from("phone_verification_challenges")
        .update({ attempts: Number(challenge.attempts) + 1 })
        .eq("id", challenge.id);
      throw new Error("The verification code is incorrect or has expired.");
    }
    const { error: updateUserError } = await admin.auth.admin.updateUserById(user.id, {
      phone: challenge.phone_e164,
      phone_confirm: true,
    });
    if (updateUserError)
      throw new Error(
        "The number was verified, but the account phone could not be updated. Contact support.",
      );
    await admin
      .from("phone_verification_challenges")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", challenge.id);
    return { ok: true as const, phone: challenge.phone_e164, verified: true };
  });
