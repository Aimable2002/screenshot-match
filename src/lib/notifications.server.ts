import type { SupabaseClient } from "@supabase/supabase-js";
import { ZernioV2Error } from "@zernio/node";
import { sendZernioSms, sendZernioSystemSms } from "./zernio.server";
import { formatMoney } from "./finance";

function isUnknownDeliveryOutcome(error: unknown) {
  if (!(error instanceof ZernioV2Error)) return false;
  return error.status === 0 || error.status >= 500 || error.accepted === true;
}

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
  const { data: preferences } = await admin.from("notification_preferences")
    .select("low_balance,campaign_updates,payment_updates,in_app_enabled,sms_enabled")
    .eq("user_id", userId).maybeSingle();
  const categoryEnabled = category === "balance"
    ? preferences?.low_balance !== false
    : category === "campaign"
      ? preferences?.campaign_updates !== false
      : ["payment", "withdrawal", "subscription"].includes(category)
        ? preferences?.payment_updates !== false
        : true;

  if (categoryEnabled && preferences?.in_app_enabled !== false) {
    const { error } = await admin.from("notifications").upsert({
      user_id: userId, business_id: businessId ?? null, channel: "in_app",
      category, title, body, idempotency_key: `${idempotencyKey}:in-app`,
      status: "sent", sent_at: new Date().toISOString(),
    }, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (error) console.error("Kaliza in-app notification could not be saved", error.message);
  }

  if (!categoryEnabled || preferences?.sms_enabled !== true) return;
  const { data: config } = await admin.from("platform_config")
    .select("notifications_enabled").eq("id", true).single();
  if (!config?.notifications_enabled) return;
  const { data: authUser, error: userError } = await admin.auth.admin.getUserById(userId);
  if (userError || !authUser.user?.phone || !authUser.user.phone_confirmed_at) return;

  const to = authUser.user.phone.startsWith("+") ? authUser.user.phone : `+${authUser.user.phone}`;
  const key = `${idempotencyKey}:sms`;
  try {
    let sent: unknown;
    if (businessId) {
      try { sent = await sendZernioSms({ businessId, to, message: body }); }
      catch { sent = await sendZernioSystemSms({ to, message: body }); }
    } else {
      sent = await sendZernioSystemSms({ to, message: body });
    }
    const result = sent as Record<string, unknown>;
    const messageId = typeof result["id"] === "string" ? result["id"]
      : typeof result["messageId"] === "string" ? result["messageId"] : null;
    await admin.from("integration_health").upsert({
      provider: "zernio", status: "healthy", last_checked_at: new Date().toISOString(),
      last_success_at: new Date().toISOString(), last_error_code: null, metadata: { capability: "sms_notifications" },
    });
    await admin.from("notifications").upsert({
      user_id: userId, business_id: businessId ?? null, channel: "sms",
      category, title, body, idempotency_key: key, status: "queued",
      provider_message_id: messageId,
    }, { onConflict: "idempotency_key", ignoreDuplicates: true });
  } catch (error) {
    console.error("Zernio SMS notification delivery failed", error);
    const message = error instanceof Error ? error.message : "Zernio SMS failed.";
    await admin.from("integration_health").upsert({
      provider: "zernio", status: "degraded", last_checked_at: new Date().toISOString(),
      last_error_code: "zernio_sms_failed",
      metadata: { message: message.slice(0, 500), capability: "sms_notifications" },
    });
    const outcomeUnknown = isUnknownDeliveryOutcome(error);
    await admin.from("notifications").upsert({
      user_id: userId, business_id: businessId ?? null, channel: "sms",
      category, title, body, idempotency_key: key,
      status: outcomeUnknown ? "queued" : "failed",
      metadata: { error: message, outcome_unknown: outcomeUnknown },
    }, { onConflict: "idempotency_key", ignoreDuplicates: true });
  }
}

export async function notifyKalizaUser(input: Parameters<typeof notifyKalizaUserInternal>[0]) {
  try { await notifyKalizaUserInternal(input); }
  catch (error) { console.error("Kaliza notification delivery failed", error); }
}

export async function notifyLowAdvertisingBalance(admin: SupabaseClient, businessId: string, userId: string) {
  const [
    { data: summaryRows, error: summaryError },
    { data: config, error: configError },
  ] = await Promise.all([
    admin.rpc("kaliza_get_wallet_summary", { p_business_id: businessId }),
    admin.from("platform_config").select("min_active_balance_minor,currency,server_timezone")
      .eq("id", true).single(),
  ]);
  const summaryRow = Array.isArray(summaryRows) ? (summaryRows[0] as Record<string, unknown> | undefined) : undefined;
  if (summaryError || configError || !config || !summaryRow) return;
  const remainingMinor = Number(summaryRow["remaining_minor"]);
  if (remainingMinor > Number(config.min_active_balance_minor)) return;
  const day = new Date().toLocaleDateString("en-CA", { timeZone: config.server_timezone });
  await notifyKalizaUser({
    admin, userId, businessId, category: "balance", title: "Advertising balance is low",
    body: "Your available advertising allocation is " + formatMoney(remainingMinor, config.currency) +
      ". Add funds before launching or continuing campaigns.",
    idempotencyKey: "balance:" + businessId + ":" + day,
  });
}
