import { getAdminClient } from "../../src/lib/supabase-admin.server";
import { notifyKalizaUser } from "../../src/lib/notifications.server";
import { requiredEnv, constantTimeEqual } from "../../src/lib/provider-http.server";
import {
  syncAllMetaCampaignInsights,
  applyCampaignOptimizationPolicies,
  enforceLowAdvertisingBalances,
} from "../../src/lib/campaigns.functions";
import { processPendingVideoJobs } from "../../src/lib/creatives.server";
import { processPendingBusinessArtifacts } from "../../src/lib/artifacts.server";
import { runCampaignMonitoringCycle } from "../../src/lib/campaign-monitoring.server";

export const config = { background: true };

export default async function maintenance(request: Request) {
  const supplied = request.headers.get("x-kaliza-worker-secret");
  if (!constantTimeEqual(supplied, requiredEnv("KALIZA_WORKER_SECRET")))
    return new Response("Unauthorized", { status: 401 });
  const admin = getAdminClient();
  const checkedAt = new Date().toISOString();
  const results: Record<string, unknown> = {};

  // V4 hosted card checkout is supported. Subscription renewals remain manual until
  // Flutterwave documents a v4 card-tokenization/consent flow for this merchant.
  try {
    const { data: dueSubscriptions, error: dueError } = await admin
      .from("subscriptions")
      .select("id,user_id,current_period_end")
      .eq("status", "active")
      .lte("current_period_end", checkedAt)
      .order("current_period_end", { ascending: true })
      .limit(25);
    if (dueError) throw dueError;
    let movedToPastDue = 0;
    for (const subscription of dueSubscriptions ?? []) {
      const { error } = await admin.rpc("kaliza_set_subscription_status", {
        p_subscription_id: subscription.id,
        p_status: "past_due",
      });
      if (error) throw error;
      await notifyKalizaUser({
        admin,
        userId: subscription.user_id,
        category: "subscription",
        title: "Subscription renewal required",
        body: "Your subscription period has ended. Renew with a new Flutterwave v4 card payment to continue receiving included AI credits.",
        idempotencyKey: `subscription:${subscription.id}:manual-renewal:${String(subscription.current_period_end)}`,
      });
      movedToPastDue += 1;
    }
    results["subscriptionRenewals"] = { due: dueSubscriptions?.length ?? 0, movedToPastDue, mode: "manual_v4_renewal" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Subscription renewal processing failed.";
    results["subscriptionRenewals"] = { status: "degraded", error: message };
    console.error("Kaliza subscription renewal processing failed", error);
  }

  try {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true") {
      results["meta"] = { status: "disabled" };
      await admin.from("integration_health").upsert({
        provider: "superclerk",
        status: "disabled",
        last_checked_at: checkedAt,
        last_error_code: null,
        metadata: { reason: "Meta execution is disabled by environment policy." },
      });
    } else {
      const meta = await syncAllMetaCampaignInsights(admin);
      const optimization = await applyCampaignOptimizationPolicies(admin);
      results["meta"] = { sync: meta, optimization };
      await admin.from("integration_health").upsert({
        provider: "superclerk",
        status: "healthy",
        last_checked_at: checkedAt,
        last_success_at: checkedAt,
        last_error_code: null,
        metadata: { sync: meta, optimization },
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scheduled Meta sync failed.";
    results["meta"] = { status: "degraded", error: message };
    await admin.from("integration_health").upsert({
      provider: "superclerk",
      status: "degraded",
      last_checked_at: checkedAt,
      last_error_code: "meta_sync_failed",
      metadata: { message: message.slice(0, 500) },
    });
    console.error("Kaliza scheduled Meta sync failed", error);
  }

  try {
    if (!process.env["OPENROUTER_API_KEY"]) {
      results["openrouter"] = { status: "not_configured" };
      await admin.from("integration_health").upsert({
        provider: "openrouter",
        status: "not_configured",
        last_checked_at: checkedAt,
        last_error_code: "openrouter_key_missing",
        metadata: {},
      });
    } else {
      const videos = await processPendingVideoJobs(admin);
      const artifacts = await processPendingBusinessArtifacts(admin);
      results["openrouter"] = { videos, artifacts };
      await admin.from("integration_health").upsert({
        provider: "openrouter",
        status:
          videos.needsAttention > 0 || artifacts.needsAttention > 0 || artifacts.failed > 0
            ? "degraded"
            : "healthy",
        last_checked_at: checkedAt,
        last_success_at: checkedAt,
        last_error_code: null,
        metadata: { videos, artifacts },
      });
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Scheduled OpenRouter job processing failed.";
    results["openrouter"] = { status: "degraded", error: message };
    await admin.from("integration_health").upsert({
      provider: "openrouter",
      status: "degraded",
      last_checked_at: checkedAt,
      last_error_code: "openrouter_job_failed",
      metadata: { message: message.slice(0, 500) },
    });
    console.error("Kaliza scheduled OpenRouter processing failed", error);
  }

  try {
    results["lowAdvertisingBalance"] = await enforceLowAdvertisingBalances(admin);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Low advertising balance enforcement failed.";
    results["lowAdvertisingBalance"] = { status: "degraded", error: message };
    console.error("Kaliza low-balance enforcement failed", error);
  }

  try {
    results["campaignAgentMonitoring"] = await runCampaignMonitoringCycle(admin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Campaign agent monitoring failed.";
    results["campaignAgentMonitoring"] = { status: "degraded", error: message };
    console.error("Kaliza campaign agent monitoring failed", error);
  }

  const { data: memoryPolicy } = await admin
    .from("platform_config")
    .select("business_memory_retention_days")
    .eq("id", true)
    .single();
  const retentionDays = Number(memoryPolicy?.business_memory_retention_days ?? 0);
  if (retentionDays > 0) {
    const staleCutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    await admin
      .from("business_knowledge")
      .update({ fact_status: "stale", updated_at: checkedAt })
      .lt("updated_at", staleCutoff)
      .in("fact_status", ["confirmed", "assumption", "needs_confirmation"]);
  }

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  await admin.from("phone_verification_challenges").delete().lt("created_at", thirtyDaysAgo);
  const rateLimitEventsCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: rateLimitEventsPruned } = await admin.from("business_rate_limit_events").delete({ count: "exact" }).lt("created_at", rateLimitEventsCutoff);
  const { count: userRateLimitEventsPruned } = await admin.from("user_rate_limit_events").delete({ count: "exact" }).lt("created_at", rateLimitEventsCutoff);
  results["rateLimitEventsPruned"] = (rateLimitEventsPruned ?? 0) + (userRateLimitEventsPruned ?? 0);
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: staleImageJobs } = await admin
    .from("image_generation_jobs")
    .select("id,business_id,user_id")
    .eq("status", "submitting")
    .lt("updated_at", staleBefore)
    .limit(50);
  for (const job of staleImageJobs ?? []) {
    const { error: updateError } = await admin
      .from("image_generation_jobs")
      .update({
        status: "needs_attention",
        error_message:
          "Image submission stopped before its provider result was recorded. Provider outcome and reserved credits require reconciliation.",
        updated_at: checkedAt,
        completed_at: checkedAt,
      })
      .eq("id", job.id)
      .eq("status", "submitting");
    if (!updateError)
      await notifyKalizaUser({
        admin,
        userId: job.user_id,
        businessId: job.business_id,
        category: "creative",
        title: "Image generation needs reconciliation",
        body: "The image provider result could not be confirmed. Reserved credits remain held while the job is reviewed.",
        idempotencyKey: "image:" + job.id + ":stale-submission",
      });
  }
  const { data: staleArtifacts } = await admin
    .from("business_artifacts")
    .select("id,business_id,uploaded_by")
    .eq("processing_status", "processing")
    .lt("updated_at", staleBefore)
    .limit(50);
  for (const artifact of staleArtifacts ?? []) {
    const { error: updateError } = await admin
      .from("business_artifacts")
      .update({
        processing_status: "needs_attention",
        last_error:
          "Document processing stopped before its result was fully recorded. Provider usage and reserved credits require reconciliation.",
        updated_at: checkedAt,
      })
      .eq("id", artifact.id)
      .eq("processing_status", "processing");
    if (!updateError)
      await notifyKalizaUser({
        admin,
        userId: artifact.uploaded_by,
        businessId: artifact.business_id,
        category: "business",
        title: "Business document needs reconciliation",
        body: "Document processing stopped before its result was fully recorded. Any uncertain AI credit reservation remains held for administrator review.",
        idempotencyKey: "artifact:" + artifact.id + ":stale-processing",
      });
  }
  results["staleArtifactsRequiringReview"] = staleArtifacts?.length ?? 0;
  const { data: staleVideoJobs } = await admin
    .from("video_generation_jobs")
    .select("id,business_id,user_id")
    .eq("status", "submitting")
    .lt("updated_at", staleBefore)
    .limit(50);
  for (const job of staleVideoJobs ?? []) {
    const { error: updateError } = await admin
      .from("video_generation_jobs")
      .update({
        status: "needs_attention",
        error_message:
          "Video submission stopped before its provider job reference was recorded. Provider outcome and reserved credits require reconciliation.",
        updated_at: checkedAt,
        completed_at: checkedAt,
      })
      .eq("id", job.id)
      .eq("status", "submitting");
    if (!updateError)
      await notifyKalizaUser({
        admin,
        userId: job.user_id,
        businessId: job.business_id,
        category: "creative",
        title: "Video generation needs reconciliation",
        body: "The video provider result could not be confirmed. Reserved credits remain held while the job is reviewed.",
        idempotencyKey: "video:" + job.id + ":stale-submission",
      });
  }
  results["mediaReconciliationRequired"] = {
    images: staleImageJobs?.length ?? 0,
    videos: staleVideoJobs?.length ?? 0,
  };
  const staleTaskBefore = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const { data: staleTasks } = await admin
    .from("agent_tasks")
    .select("id,request_id,business_id,active_rate_limit_request_id")
    .in("status", ["queued", "processing"])
    .lt("updated_at", staleTaskBefore)
    .limit(50);
  const staleTaskIds = (staleTasks ?? []).map((task) => task.id);
  const { data: runningToolEvents } = staleTaskIds.length
    ? await admin.from("agent_task_events").select("task_id").in("task_id", staleTaskIds).eq("status", "running")
    : { data: [] as { task_id: string }[] };
  const ambiguousTaskIds = new Set((runningToolEvents ?? []).map((event) => event.task_id));
  for (const task of staleTasks ?? []) {
    const ambiguous = ambiguousTaskIds.has(task.id);
    await admin
      .from("agent_tasks")
      .update(ambiguous ? {
        status: "needs_attention",
        error_code: "stale_tool_execution_unknown",
        completed_at: checkedAt,
        lease_expires_at: null,
        active_rate_limit_request_id: null,
        updated_at: checkedAt,
      } : {
        status: "paused",
        pause_reason: "worker_interruption",
        paused_at: checkedAt,
        error_code: "stale_worker_interruption",
        completed_at: null,
        lease_expires_at: null,
        active_rate_limit_request_id: null,
        updated_at: checkedAt,
      })
      .eq("id", task.id)
      .in("status", ["queued", "processing"]);
  }
  const staleRequestIds = (staleTasks ?? [])
    .map((task) => task.active_rate_limit_request_id ?? task.request_id)
    .filter(Boolean);
  const staleBusinessRequestIds = (staleTasks ?? [])
    .filter((task) => task.business_id !== null)
    .map((task) => task.active_rate_limit_request_id ?? task.request_id)
    .filter(Boolean);
  const staleWorkspaceRequestIds = (staleTasks ?? [])
    .filter((task) => task.business_id === null)
    .map((task) => task.active_rate_limit_request_id ?? task.request_id)
    .filter(Boolean);
  if (staleBusinessRequestIds.length) {
    await admin.from("business_rate_limit_events").update({ completed_at: checkedAt })
      .in("request_id", staleBusinessRequestIds).eq("bucket_key", "agent").is("completed_at", null);
  }
  if (staleWorkspaceRequestIds.length) {
    await admin.from("user_rate_limit_events").update({ completed_at: checkedAt })
      .in("request_id", staleWorkspaceRequestIds).eq("bucket_key", "agent_workspace").is("completed_at", null);
  }

  await admin.from("integration_health").upsert({
    provider: "supabase",
    status: "healthy",
    last_checked_at: checkedAt,
    last_success_at: checkedAt,
    last_error_code: null,
    metadata: {},
  });

  return new Response(JSON.stringify({ ok: true, checkedAt, results }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
