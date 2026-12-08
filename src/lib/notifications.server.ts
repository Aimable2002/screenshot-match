import type { SupabaseClient } from "@supabase/supabase-js";
import { sendBirdSms } from "./bird.server";
import { ProviderRequestError } from "./provider-http.server";
import { formatMoney } from "./finance";

async function notifyKalizaUserInternal(input: {
  admin: SupabaseClient;
  userId: string;
  businessId?: string | null;
  category: string;
  title: string;
  body: string;
  idempotencyKey: string;
}) {
  const { admin, userId, businessId, category, title, body, idempotencyKey } = input;
  const { data: preferences } = await admin
    .from("notification_preferences")
    .select("low_balance,campaign_updates,payment_updates,in_app_enabled,sms_enabled")
    .eq("user_id", userId)
    .maybeSingle();
  const categoryEnabled =
    category === "balance"
      ? preferences?.low_balance !== false
      : category === "campaign"
        ? preferences?.campaign_updates !== false
        : ["payment", "withdrawal", "subscription"].includes(category)
          ? preferences?.payment_updates !== false
          : true;
  if (categoryEnabled && preferences?.in_app_enabled !== false) {
    const { error: inAppError } = await admin.from("notifications").upsert(
      {
        user_id: userId,
        business_id: businessId ?? null,
        channel: "in_app",
        category,
        title,
        body,
        idempotency_key: `${idempotencyKey}:in-app`,
        status: "sent",
        sent_at: new Date().toISOString(),
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true },
    );
    if (inAppError)
      console.error("Kaliza in-app notification could not be saved", inAppError.message);
  }

  if (
    !categoryEnabled ||
    preferences?.sms_enabled !== true ||
    process.env["KALIZA_NOTIFICATIONS_ENABLED"] !== "true"
  )
    return;
  const { data: config } = await admin
    .from("platform_config")
    .select("notifications_enabled")
    .eq("id", true)
    .single();
  if (!config?.notifications_enabled) return;
  const { data: authUser, error: userError } = await admin.auth.admin.getUserById(userId);
  if (userError || !authUser.user?.phone || !authUser.user.phone_confirmed_at) return;
  try {
    const sent = await sendBirdSms({
      to: authUser.user.phone.startsWith("+") ? authUser.user.phone : `+${authUser.user.phone}`,
      body,
      idempotencyKey: `${idempotencyKey}:sms`,
    });
    const result = sent as Record<string, unknown>;
    const messageId =
      typeof result["id"] === "string"
        ? result["id"]
        : typeof result["messageId"] === "string"
          ? result["messageId"]
          : null;
    try {
      await admin.from("integration_health").upsert({
        provider: "bird",
        status: "healthy",
        last_checked_at: new Date().toISOString(),
        last_success_at: new Date().toISOString(),
        last_error_code: null,
        metadata: {},
      });
    } catch (logError) {
      console.error("Bird health logging failed", logError);
    }
    await admin.from("notifications").upsert(
      {
        user_id: userId,
        business_id: businessId ?? null,
        channel: "sms",
        category,
        title,
        body,
        idempotency_key: `${idempotencyKey}:sms`,
        status: "queued",
        provider_message_id: messageId,
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Bird SMS failed";
    try {
      await admin.from("integration_health").upsert({
        provider: "bird",
        status: "degraded",
        last_checked_at: new Date().toISOString(),
        last_error_code: "bird_sms_failed",
        metadata: { message: message.slice(0, 500) },
      });
    } catch (logError) {
      console.error("Bird health logging failed", logError);
    }
    const outcomeUnknown = error instanceof ProviderRequestError && error.outcomeUnknown;
    await admin.from("notifications").upsert(
      {
        user_id: userId,
        business_id: businessId ?? null,
        channel: "sms",
        category,
        title,
        body,
        idempotency_key: `${idempotencyKey}:sms`,
        status: outcomeUnknown ? "queued" : "failed",
        metadata: { error: message, outcome_unknown: outcomeUnknown },
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true },
    );
  }
}

export async function notifyKalizaUser(input: Parameters<typeof notifyKalizaUserInternal>[0]) {
  try {
    await notifyKalizaUserInternal(input);
  } catch (error) {
    console.error("Kaliza notification delivery failed", error);
  }
}

export async function notifyLowAdvertisingBalance(
  admin: SupabaseClient,
  businessId: string,
  userId: string,
) {
  const [
    { data: summaryRows, error: summaryError },
    { data: config, error: configError },
  ] = await Promise.all([
    admin.rpc("kaliza_get_wallet_summary", { p_business_id: businessId }),
    admin
      .from("platform_config")
      .select("min_active_balance_minor,currency,server_timezone")
      .eq("id", true)
      .single(),
  ]);
  const summaryRow = Array.isArray(summaryRows)
    ? (summaryRows[0] as Record<string, unknown> | undefined)
    : undefined;
  if (summaryError || configError || !config || !summaryRow) return;
  const remainingMinor = Number(summaryRow["remaining_minor"]);
  const threshold = Number(config.min_active_balance_minor);
  if (remainingMinor > threshold) return;
  const day = new Date().toLocaleDateString("en-CA", { timeZone: config.server_timezone });
  await notifyKalizaUser({
    admin,
    userId,
    businessId,
    category: "balance",
    title: "Advertising balance is low",
    body:
      "Your available advertising allocation is " +
      formatMoney(remainingMinor, config.currency) +
      ". Add funds before launching or continuing campaigns.",
    idempotencyKey: "balance:" + businessId + ":" + day,
  });
}
