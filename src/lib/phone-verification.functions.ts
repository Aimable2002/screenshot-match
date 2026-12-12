import { createServerFn } from "@tanstack/react-start";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { sendZernioSystemSms } from "./zernio.server";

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

function hashCode(userId: string, challengeId: string, code: string) {
  return createHmac("sha256", requiredEnv("KALIZA_WORKER_SECRET"))
    .update(userId + ":" + challengeId + ":" + code)
    .digest("hex");
}

export const startPhoneVerification = createServerFn({ method: "POST" })
  .inputValidator((value) => z.object({
    accessToken: z.string().min(20),
    phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  }).parse(value))
  .handler(async ({ data }) => {
    if (process.env["KALIZA_NOTIFICATIONS_ENABLED"] !== "true")
      throw new Error("Phone verification messaging is disabled by deployment configuration.");
    const user = await getUser(data.accessToken);
    const admin = getAdminClient();
    const { data: config } = await admin.from("platform_config")
      .select("notifications_enabled,zernio_system_sms_account_id").eq("id", true).single();
    if (!config?.notifications_enabled) throw new Error("SMS notifications are disabled by an administrator.");
    if (!config.zernio_system_sms_account_id)
      throw new Error("Phone verification is not configured yet. Kaliza needs an active Zernio SMS sender.");

    const { data: existingUser } = await admin.auth.admin.getUserById(user.id);
    if (existingUser.user?.phone === data.phone && existingUser.user.phone_confirmed_at)
      return { ok: true as const, alreadyVerified: true };

    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { data: recent } = await admin.from("phone_verification_challenges")
      .select("id").eq("user_id", user.id).is("consumed_at", null)
      .gte("created_at", oneMinuteAgo).limit(1).maybeSingle();
    if (recent) throw new Error("Wait at least one minute before requesting another verification code.");

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count } = await admin.from("phone_verification_challenges")
      .select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", oneDayAgo);
    if (Number(count ?? 0) >= 5) throw new Error("You have reached the daily phone verification limit.");

    const challengeId = randomUUID();
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const { error: insertError } = await admin.from("phone_verification_challenges").insert({
      id: challengeId,
      user_id: user.id,
      phone_e164: data.phone,
      code_hash: hashCode(user.id, challengeId, code),
      expires_at: expiresAt.toISOString(),
    });
    if (insertError) throw new Error("Phone verification could not be initialized.");

    try {
      await sendZernioSystemSms({
        to: data.phone,
        message: `Your Kaliza verification code is ${code}. It expires in 10 minutes. Do not share this code.`,
      });
      await admin.from("integration_health").upsert({
        provider: "zernio",
        status: "healthy",
        last_checked_at: new Date().toISOString(),
        last_success_at: new Date().toISOString(),
        last_error_code: null,
        metadata: { capability: "sms_verification" },
      });
      return { ok: true as const, challengeId, expiresInSeconds: 600 };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Zernio SMS failed.";
      await admin.from("phone_verification_challenges")
        .update({ consumed_at: new Date().toISOString() }).eq("id", challengeId);
      await admin.from("integration_health").upsert({
        provider: "zernio",
        status: "degraded",
        last_checked_at: new Date().toISOString(),
        last_error_code: "zernio_sms_verification_failed",
        metadata: { message: message.slice(0, 500), capability: "sms_verification" },
      });
      throw new Error("Zernio could not send the verification code. Check the SMS sender configuration and try again.");
    }
  });

export const verifyPhoneNumber = createServerFn({ method: "POST" })
  .inputValidator((value) => z.object({
    accessToken: z.string().min(20),
    challengeId: z.string().uuid(),
    code: z.string().regex(/^\d{6}$/),
  }).parse(value))
  .handler(async ({ data }) => {
    const user = await getUser(data.accessToken);
    const admin = getAdminClient();
    const { data: challenge, error } = await admin.from("phone_verification_challenges")
      .select("*").eq("id", data.challengeId).eq("user_id", user.id)
      .is("consumed_at", null).maybeSingle();
    if (error || !challenge) throw new Error("This verification request is no longer available. Request a new code.");
    if (new Date(challenge.expires_at).getTime() <= Date.now())
      throw new Error("This verification code has expired. Request a new one.");
    if (Number(challenge.attempts) >= 5) throw new Error("Too many incorrect codes. Request a new verification code.");

    const expected = Buffer.from(String(challenge.code_hash), "hex");
    const supplied = Buffer.from(hashCode(user.id, challenge.id, data.code), "hex");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
      await admin.from("phone_verification_challenges")
        .update({ attempts: Number(challenge.attempts) + 1 }).eq("id", challenge.id);
      throw new Error("The verification code is incorrect or has expired.");
    }

    const { error: updateUserError } = await admin.auth.admin.updateUserById(user.id, {
      phone: challenge.phone_e164,
      phone_confirm: true,
    });
    if (updateUserError) throw new Error("The number was verified, but the account phone could not be updated. Contact support.");
    await admin.from("phone_verification_challenges")
      .update({ consumed_at: new Date().toISOString() }).eq("id", challenge.id);
    return { ok: true as const, phone: challenge.phone_e164, verified: true };
  });
