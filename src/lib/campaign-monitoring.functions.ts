import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { centralAdvertisingAccountId, runAdvertisingOperation } from "./advertising-provider.server";
import { notifyKalizaUser } from "./notifications.server";

const reviewSchema = z.object({
  accessToken: z.string().min(20),
  runId: z.string().uuid(),
});
const historySchema = z.object({ accessToken: z.string().min(20) });

async function resolveUser(token: string) {
  const client = createClient(requiredEnv("KALIZA_SUPABASE_URL"), requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired. Sign in again.");
  return data.user;
}

export const listCampaignMonitoringHistory = createServerFn({ method: "POST" })
  .inputValidator((v) => historySchema.parse(v))
  .handler(async ({ data }) => {
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: businesses, error: businessError } = await admin
      .from("businesses").select("id,name").eq("owner_id", user.id).order("created_at", { ascending: true });
    if (businessError) throw new Error("Your agency workspaces could not be loaded.");
    const ids = (businesses ?? []).map((business) => business.id);
    if (!ids.length) return [];
    const { data: runs, error } = await admin
      .from("campaign_monitoring_runs")
      .select("id,campaign_id,business_id,status,scheduled_at,started_at,completed_at,metrics_snapshot,analysis,decision,action_taken,approval_status,proposed_action,reviewed_at,execution_error,campaigns(name,status)")
      .in("business_id", ids)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error("Campaign monitoring history could not be loaded.");
    const businessNames = new Map((businesses ?? []).map((business) => [business.id, business.name]));
    return (runs ?? []).map((run) => ({ ...run, business_name: businessNames.get(run.business_id) ?? "Workspace" }));
  });

export const rejectCampaignMonitoringAction = createServerFn({ method: "POST" })
  .inputValidator((v) => reviewSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: run, error } = await admin.from("campaign_monitoring_runs")
      .select("id,business_id,approval_status,status")
      .eq("id", data.runId).maybeSingle();
    if (error || !run) throw new Error("This recommendation could not be found.");
    const { data: business } = await admin.from("businesses").select("id").eq("id", run.business_id).eq("owner_id", user.id).maybeSingle();
    if (!business) throw new Error("You do not have permission to review this recommendation.");
    if (run.approval_status !== "pending" || run.status !== "approval_required")
      throw new Error("This recommendation has already been reviewed or is no longer actionable.");
    const now = new Date().toISOString();
    const { data: updated, error: updateError } = await admin.from("campaign_monitoring_runs")
      .update({ approval_status: "rejected", status: "completed", reviewed_by: user.id, reviewed_at: now, updated_at: now })
      .eq("id", data.runId).eq("approval_status", "pending").eq("status", "approval_required")
      .select("id").maybeSingle();
    if (updateError || !updated) throw new Error("The recommendation changed before your decision could be saved. Refresh and try again.");
    await notifyKalizaUser({
      admin, userId: user.id, businessId: run.business_id, category: "campaign",
      title: "Recommendation declined",
      body: "Kaliza recorded your decision. The proposed campaign action was not executed.",
      idempotencyKey: "campaign-monitor:" + run.id + ":rejected",
    });
    return { ok: true as const, approvalStatus: "rejected" as const };
  });

export const approveCampaignMonitoringAction = createServerFn({ method: "POST" })
  .inputValidator((v) => reviewSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: run, error } = await admin.from("campaign_monitoring_runs")
      .select("id,campaign_id,business_id,approval_status,status,decision,proposed_action,analysis,metrics_snapshot,action_taken")
      .eq("id", data.runId).maybeSingle();
    if (error || !run) throw new Error("This recommendation could not be found.");
    const { data: business } = await admin.from("businesses").select("id").eq("id", run.business_id).eq("owner_id", user.id).maybeSingle();
    if (!business) throw new Error("You do not have permission to approve this recommendation.");
    if (run.approval_status === "approved" && run.action_taken === "paused")
      return { ok: true as const, actionTaken: "paused" as const };
    if (run.approval_status !== "pending" || run.status !== "approval_required")
      throw new Error("This recommendation has already been reviewed or is no longer actionable.");

    const proposed = run.proposed_action && typeof run.proposed_action === "object"
      ? run.proposed_action as Record<string, unknown> : {};
    const analysis = run.analysis && typeof run.analysis === "object"
      ? run.analysis as Record<string, unknown> : {};
    const actionType = String(proposed.type ?? proposed.action ?? (run.decision === "pause" ? "pause" : ""));
    if (actionType !== "pause" && run.decision !== "pause")
      throw new Error("This recommendation requires a strategy review. Kaliza has not enabled automatic execution for this action type yet.");
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
      throw new Error("Meta execution is currently disabled. Your approval has not been applied.");

    const now = new Date().toISOString();
    const { data: claimed, error: claimError } = await admin.from("campaign_monitoring_runs")
      .update({ approval_status: "approved", status: "processing", reviewed_by: user.id, reviewed_at: now, execution_started_at: now, execution_error: null, updated_at: now })
      .eq("id", data.runId).eq("approval_status", "pending").eq("status", "approval_required")
      .select("id").maybeSingle();
    if (claimError || !claimed) throw new Error("Another request has already reviewed this recommendation. Refresh the report.");

    try {
      const { data: campaign, error: campaignError } = await admin.from("campaigns")
        .select("id,business_id,created_by,status,provider_campaign_id,manually_paused,reserved_minor")
        .eq("id", run.campaign_id).eq("business_id", run.business_id).maybeSingle();
      if (campaignError || !campaign) throw new Error("The campaign could not be loaded.");
      if (campaign.status !== "active" && campaign.status !== "paused")
        throw new Error("This campaign is no longer in a state where a pause recommendation can be applied.");
      if (campaign.manually_paused && campaign.status === "paused")
        throw new Error("The campaign is manually paused. Kaliza will not override the owner's manual control.");
      const providerCampaignId = String(campaign.provider_campaign_id ?? "");
      if (!providerCampaignId) throw new Error("The campaign has no confirmed Meta campaign reference.");
      const accountId = centralAdvertisingAccountId();
      let verifiedStatus = "";
      const current = await runAdvertisingOperation("campaign.get", { accountId, campaignId: providerCampaignId });
      verifiedStatus = String((current as Record<string, unknown>).effective_status ?? (current as Record<string, unknown>).status ?? "").toUpperCase();
      if (!["PAUSED","ARCHIVED","DISABLED","CAMPAIGN_PAUSED","ADSET_PAUSED","AD_PAUSED"].includes(verifiedStatus)) {
        await runAdvertisingOperation("campaign.status.set", { accountId, campaignId: providerCampaignId, status: "PAUSED" }, "campaign-review:" + run.id + ":pause");
        const verification = await runAdvertisingOperation("campaign.get", { accountId, campaignId: providerCampaignId });
        verifiedStatus = String((verification as Record<string, unknown>).effective_status ?? (verification as Record<string, unknown>).status ?? "").toUpperCase();
      }
      if (!["PAUSED","ARCHIVED","DISABLED","CAMPAIGN_PAUSED","ADSET_PAUSED","AD_PAUSED"].includes(verifiedStatus))
        throw new Error("Meta has not confirmed the pause. The action needs reconciliation.");
      if (Number(campaign.reserved_minor ?? 0) > 0) {
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason: "Owner approved Kaliza's campaign pause recommendation.",
        });
        if (releaseError) throw new Error("Meta confirmed the pause, but Kaliza could not release the unused advertising reservation. This needs reconciliation.");
      }
      const completedAt = new Date().toISOString();
      const { error: localError } = await admin.from("campaigns").update({
        status: "paused",
        pause_reason: "agent_protection:owner_approved",
        updated_at: completedAt,
      }).eq("id", campaign.id).in("status", ["active","paused"]);
      if (localError) throw new Error("Meta confirmed the pause and reservation release, but Kaliza could not update its campaign record. This needs reconciliation.");
      await admin.from("campaign_optimization_events").insert({
        business_id: run.business_id, campaign_id: campaign.id, action: "pause",
        reason: String((analysis.reason as string) ?? "Owner approved the campaign agent's pause recommendation."),
        metrics: run.metrics_snapshot ?? {}, status: "succeeded",
      });
      const { error: finalError } = await admin.from("campaign_monitoring_runs").update({
        status: "completed", action_taken: "paused", approval_status: "approved", execution_error: null,
        completed_at: completedAt, updated_at: completedAt,
      }).eq("id", run.id).eq("approval_status", "approved");
      if (finalError) throw new Error("The pause completed but its report could not be finalized. This needs reconciliation.");
      await notifyKalizaUser({
        admin, userId: user.id, businessId: run.business_id, category: "campaign",
        title: "Approved campaign pause completed",
        body: "Meta confirmed the campaign is paused. Kaliza updated the campaign record and released the unused advertising reservation.",
        idempotencyKey: "campaign-monitor:" + run.id + ":approved-paused",
      });
      return { ok: true as const, actionTaken: "paused" as const };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Approved action needs reconciliation.";
      await admin.from("campaign_monitoring_runs").update({
        status: "needs_attention", execution_error: message.slice(0, 1000),
        error_message: message.slice(0, 1000), lease_expires_at: null, updated_at: new Date().toISOString(),
      }).eq("id", run.id).eq("approval_status", "approved");
      await notifyKalizaUser({
        admin, userId: user.id, businessId: run.business_id, category: "campaign",
        title: "Approved action needs attention",
        body: "Kaliza could not confirm every step of the approved pause. No automatic retry will be made. The campaign report is marked for reconciliation.",
        idempotencyKey: "campaign-monitor:" + run.id + ":approval-needs-attention",
      });
      throw new Error(message);
    }
  });
