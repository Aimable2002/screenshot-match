import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { centralMetaAccountId, runMetaTool } from "./zernio-meta.server";
import { requiredEnv } from "./provider-http.server";
import { notifyKalizaUser } from "./notifications.server";

const requestSchema = z.object({
  accessToken: z.string().min(20),
  businessId: z.string().uuid(),
  requestId: z.string().uuid(),
  amountMinor: z.number().int().positive(),
});
const adminSchema = z.object({
  accessToken: z.string().min(20),
  withdrawalId: z.string().uuid(),
  action: z.enum(["resolve", "approve", "processing", "reject", "paid"]),
  note: z.string().max(1000).optional(),
  payoutReference: z.string().max(160).optional(),
});

async function authenticatedUser(token: string) {
  const auth = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  return data.user;
}

export const requestBusinessWithdrawal = createServerFn({ method: "POST" })
  .inputValidator((v) => requestSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await authenticatedUser(data.accessToken);
    const admin = getAdminClient();
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    const { data: activeCampaigns, error: campaignError } = await admin
      .from("campaigns")
      .select("id,provider_campaign_id,status")
      .eq("business_id", data.businessId)
      .in("status", ["active", "paused"])
      .not("provider_campaign_id", "is", null);
    if (campaignError) throw new Error("Active campaign state could not be checked.");
    const { data: withdrawalId, error } = await admin.rpc("kaliza_request_withdrawal", {
      p_user_id: user.id,
      p_business_id: data.businessId,
      p_request_id: data.requestId,
      p_amount_minor: data.amountMinor,
    });
    if (error || !withdrawalId)
      throw new Error(error?.message ?? "Withdrawal request could not be created.");

    const { data: currentWithdrawal, error: withdrawalReadError } = await admin
      .from("withdrawal_requests")
      .select("status")
      .eq("id", withdrawalId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (withdrawalReadError || !currentWithdrawal)
      throw new Error("The withdrawal request could not be verified.");
    if (currentWithdrawal.status !== "reconciling") {
      return {
        ok: true as const,
        withdrawalId,
        status: currentWithdrawal.status,
        campaignsRequiringPause: 0,
        replayed: true,
      };
    }

    const failures: string[] = [];
    for (const campaign of activeCampaigns ?? []) {
      try {
        await runMetaTool(
          "meta_ads_set_campaign_status",
          {
            accountId: centralMetaAccountId(),
            campaignId: campaign.provider_campaign_id,
            status: "PAUSED",
          },
          `withdrawal:${withdrawalId}:pause:${campaign.id}`,
        );
        const { error: campaignUpdateError } = await admin
          .from("campaigns")
          .update({
            status: "paused",
            pause_reason: "withdrawal_request",
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id);
        if (campaignUpdateError)
          throw new Error("Meta paused the campaign but Kaliza could not record its paused state.");
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason: "Campaign paused for customer withdrawal; unused budget released",
        });
        if (releaseError) {
          failures.push(campaign.id);
          await admin
            .from("campaigns")
            .update({
              pause_reason: "reservation_release_pending",
              updated_at: new Date().toISOString(),
            })
            .eq("id", campaign.id);
          console.error(
            "Campaign reservation release needs reconciliation",
            campaign.id,
            releaseError,
          );
          continue;
        }
      } catch (error) {
        failures.push(campaign.id);
        await admin
          .from("campaigns")
          .update({
            status: campaign.status,
            pause_reason: "provider_pause_pending",
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id);
        console.error("Campaign pause needs reconciliation", campaign.id, error);
      }
    }
    await admin
      .from("withdrawal_requests")
      .update({
        status: "reconciling",
        admin_note: failures.length
          ? "One or more campaigns need pause or reservation reconciliation. Marketing remains frozen; reconcile provider state and delayed Meta spend before approval."
          : "Meta pause requests were confirmed. Reconcile delayed Meta spend and verify recoverable funds before approval.",
        customer_message: failures.length
          ? "Your marketing is paused while Kaliza confirms every campaign has stopped and reconciles the recoverable balance."
          : "Your marketing is paused. Kaliza is reconciling delayed advertising spend before your withdrawal can be approved.",
      })
      .eq("id", withdrawalId)
      .eq("status", "reconciling");
    await notifyKalizaUser({
      admin,
      userId: user.id,
      businessId: data.businessId,
      category: "withdrawal",
      title: "Withdrawal request received",
      body: failures.length
        ? "Your withdrawal is frozen for reconciliation. Marketing is stopped in Kaliza, and one or more campaign balances need provider or ledger reconciliation."
        : "Your withdrawal request is recorded. Marketing is frozen, campaigns were asked to pause and Meta spend must be reconciled before payout.",
      idempotencyKey: `withdrawal:${withdrawalId}:requested`,
    });
    return {
      ok: true as const,
      withdrawalId,
      status: "reconciling" as const,
      campaignsRequiringPause: failures.length,
    };
  });

export const adminWithdrawalAction = createServerFn({ method: "POST" })
  .inputValidator((v) => adminSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await authenticatedUser(data.accessToken);
    const admin = getAdminClient();
    const { data: role } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .maybeSingle();
    if (!role) throw new Error("Administrator access required.");
    if (data.action === "paid" && !data.payoutReference?.trim())
      throw new Error("Enter the external payout reference before marking a withdrawal paid.");
    if (data.action === "resolve" && !data.note?.trim())
      throw new Error(
        "Record the Meta pause and spend reconciliation before resolving this request.",
      );
    const { error } = await admin.rpc("kaliza_admin_withdrawal_action", {
      p_withdrawal_id: data.withdrawalId,
      p_action: data.action,
      p_admin_note: data.note ?? null,
      p_payout_reference: data.payoutReference ?? null,
    });
    if (error) { console.error("Admin withdrawal action failed", error); throw new Error("The withdrawal action could not be completed. Please try again."); }
    const { data: withdrawal } = await admin
      .from("withdrawal_requests")
      .select("user_id,business_id,requested_minor,currency,status")
      .eq("id", data.withdrawalId)
      .maybeSingle();
    if (withdrawal) {
      const messages = {
        resolve: [
          "Withdrawal reconciliation completed",
          "Your withdrawal is ready for administrator approval.",
        ],
        approve: [
          "Withdrawal approved",
          "Your withdrawal has been approved. Kaliza will process the manual payout.",
        ],
        processing: [
          "Withdrawal processing",
          "Your approved withdrawal is being processed manually.",
        ],
        reject: [
          "Withdrawal declined",
          "Your withdrawal request was declined and the frozen amount was released. Marketing remains paused.",
        ],
        paid: [
          "Withdrawal paid",
          "Your withdrawal payout has been confirmed by Kaliza. Marketing remains paused and will not restart automatically.",
        ],
      } as const;
      const [title, body] = messages[data.action];
      const customerMessages = {
        resolve: "Withdrawal reconciliation is complete. Your request is ready for administrator approval.",
        approve: "Your withdrawal has been approved and is awaiting manual payout.",
        processing: "Your approved withdrawal is being processed.",
        reject: "Your withdrawal was declined and the frozen amount was returned to your advertising wallet. Marketing remains paused.",
        paid: "Your withdrawal payout has been confirmed. Marketing remains paused and will not restart automatically.",
      } as const;
      await admin
        .from("withdrawal_requests")
        .update({ customer_message: customerMessages[data.action] })
        .eq("id", data.withdrawalId);
      await notifyKalizaUser({
        admin,
        userId: withdrawal.user_id,
        businessId: withdrawal.business_id,
        category: "withdrawal",
        title,
        body,
        idempotencyKey: `withdrawal:${data.withdrawalId}:${data.action}`,
      });
    }
    await admin.from("admin_audit_log").insert({
      actor_user_id: user.id,
      action: "withdrawal_" + data.action,
      entity_type: "withdrawal",
      entity_id: data.withdrawalId,
      details: {
        status: withdrawal?.status ?? null,
        note: data.note ?? "",
        payout_reference: data.payoutReference ?? "",
      },
    });
    return { ok: true as const, action: data.action };
  });
