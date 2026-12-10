import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { centralAdvertisingAccountId, runAdvertisingOperation } from "./advertising-provider.server";
import { notifyKalizaUser } from "./notifications.server";

type AdminClient = ReturnType<typeof getAdminClient>;
type MetricRow = {
  date: string;
  impressions: number | null;
  reach: number | null;
  clicks: number | null;
  landing_page_views: number | null;
  spend_minor: number | null;
  results: number | null;
  result_type: string | null;
  frequency: number | null;
  cost_per_result_minor: number | null;
};

function summarize(rows: MetricRow[]) {
  return rows.reduce(
    (total, row) => ({
      impressions: total.impressions + Number(row.impressions ?? 0),
      reach: total.reach + Number(row.reach ?? 0),
      clicks: total.clicks + Number(row.clicks ?? 0),
      landingPageViews: total.landingPageViews + Number(row.landing_page_views ?? 0),
      spendMinor: total.spendMinor + Number(row.spend_minor ?? 0),
      results: total.results + Number(row.results ?? 0),
      maxFrequency: Math.max(total.maxFrequency, Number(row.frequency ?? 0)),
    }),
    { impressions: 0, reach: 0, clicks: 0, landingPageViews: 0, spendMinor: 0, results: 0, maxFrequency: 0 },
  );
}

function parseAnalysis(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("The campaign agent returned an invalid analysis.");
  const data = value as Record<string, unknown>;
  const decision = String(data["decision"] ?? "");
  if (!["continue", "pause", "recommend", "approval_required", "insufficient_data"].includes(decision))
    throw new Error("The campaign agent returned an unsupported decision.");
  const text = (key: string, max: number) => typeof data[key] === "string" ? String(data[key]).trim().slice(0, max) : "";
  const observations = Array.isArray(data["observations"])
    ? data["observations"].filter((item): item is string => typeof item === "string").slice(0, 8).map((item) => item.slice(0, 500))
    : [];
  return {
    decision,
    confidence: Math.max(0, Math.min(1, Number(data["confidence"] ?? 0))),
    summary: text("summary", 2000),
    reason: text("reason", 1500),
    observations,
    recommendedNextStep: text("recommended_next_step", 1500),
    proposedAction: data["proposed_action"] && typeof data["proposed_action"] === "object" ? data["proposed_action"] : {},
  };
}

async function analyzeCampaign(input: {
  campaign: Record<string, unknown>;
  business: Record<string, unknown>;
  metrics: { recent: ReturnType<typeof summarize>; previous: ReturnType<typeof summarize>; recentDays: number; previousDays: number };
}) {
  const apiKey = requiredEnv("OPENROUTER_API_KEY");
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env["KALIZA_APP_URL"] ?? process.env["URL"] ?? "https://kalizaa.netlify.app",
      "X-Title": "Kaliza Campaign Monitoring",
    },
    body: JSON.stringify({
      model: "openrouter/auto",
      temperature: 0.2,
      max_tokens: 900,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are Kaliza's autonomous campaign-protection and learning agent. Analyze only the supplied verified Meta campaign facts. Do not promise leads, traffic, sales or outcomes. Compare recent performance with the previous period, distinguish evidence from interpretation, and state uncertainty. Choose continue when evidence is insufficient or normal; recommend for a useful non-destructive next step; approval_required when a material strategy or budget change is appropriate; pause only when the evidence strongly indicates continued spend is likely wasteful or harmful. Pausing is the only automatic intervention. Never recommend increasing budget or claim an action has happened. Return JSON with decision (continue|pause|recommend|approval_required|insufficient_data), confidence (0..1), summary, reason, observations (string array), recommended_next_step, proposed_action (object). If there is too little evidence, choose insufficient_data.",
        },
        {
          role: "user",
          content: JSON.stringify({
            campaign: input.campaign,
            business: input.business,
            performance: input.metrics,
            constraints: [
              "Campaigns are evaluated independently.",
              "Only pause when confidence is at least 0.85 and observed spend/performance provides concrete justification.",
              "A pause protects the remaining budget; it is not a declaration that the business or campaign idea failed.",
              "Any resume, budget change or material strategy change requires owner approval.",
            ],
          }),
        },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error("OpenRouter campaign analysis failed (" + response.status + ").");
  const choices = Array.isArray(body["choices"]) ? body["choices"] as Array<Record<string, unknown>> : [];
  const message = choices[0]?.["message"] as Record<string, unknown> | undefined;
  const raw = message?.["content"];
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  const usage = body["usage"] && typeof body["usage"] === "object" ? body["usage"] as Record<string, unknown> : {};
  return {
    analysis: parseAnalysis(parsed),
    model: typeof body["model"] === "string" ? body["model"] : "openrouter/auto",
    requestId: typeof body["id"] === "string" ? body["id"] : null,
    providerCostUsd: Number.isFinite(Number(usage["cost"])) ? Number(usage["cost"]) : null,
  };
}

async function pauseAndVerifyCampaign(campaign: Record<string, unknown>, runId: string) {
  const providerCampaignId = String(campaign["provider_campaign_id"] ?? "");
  if (!providerCampaignId) throw new Error("Campaign has no confirmed Meta campaign ID.");
  await runAdvertisingOperation("campaign.status.set",
    { accountId: centralAdvertisingAccountId(), campaignId: providerCampaignId, status: "PAUSED" },
    "campaign-monitor:" + runId + ":pause",
  );
  const verification = await runAdvertisingOperation("campaign.get", {
    accountId: centralAdvertisingAccountId(),
    campaignId: providerCampaignId,
  });
  const status = String(
    (verification as Record<string, unknown>)["effective_status"] ??
      (verification as Record<string, unknown>)["status"] ?? "",
  ).toUpperCase();
  if (!["PAUSED", "ARCHIVED", "DISABLED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "AD_PAUSED"].includes(status))
    throw new Error("Meta did not confirm that the campaign is paused.");
}

export async function runCampaignMonitoringCycle(admin: AdminClient) {
  if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true" || !process.env["OPENROUTER_API_KEY"])
    return { queued: 0, completed: 0, paused: 0, skipped: true as const };

  const { data: config, error: configError } = await admin
    .from("platform_config")
    .select("meta_execution_enabled,agent_enabled,campaign_agent_monitor_interval_hours,currency,currency_precision")
    .eq("id", true)
    .single();
  if (configError || !config) throw new Error("Campaign agent monitoring configuration is unavailable.");
  if (!config.meta_execution_enabled || !config.agent_enabled) return { queued: 0, completed: 0, paused: 0, skipped: true as const };

  const now = new Date();
  const intervalHours = Math.max(1, Math.min(168, Number(config.campaign_agent_monitor_interval_hours ?? 6)));
  const dueBefore = new Date(now.getTime() - intervalHours * 3600000).toISOString();
  const { data: campaigns, error: campaignsError } = await admin
    .from("campaigns")
    .select("id,business_id,created_by,name,objective,status,provider_campaign_id,budget_minor,reserved_minor,currency,provider_data,manually_paused,last_agent_monitor_at")
    .eq("status", "active")
    .not("provider_campaign_id", "is", null)
    .or("last_agent_monitor_at.is.null,last_agent_monitor_at.lte." + dueBefore)
    .order("last_agent_monitor_at", { ascending: true, nullsFirst: true })
    .limit(40);
  if (campaignsError) throw new Error("Due campaigns could not be loaded for AI monitoring.");

  let queued = 0;
  for (const campaign of campaigns ?? []) {
    const { data: permission } = await admin
      .from("campaign_agent_permissions")
      .select("monitoring_enabled")
      .eq("business_id", campaign.business_id)
      .maybeSingle();
    if (permission?.monitoring_enabled === false) continue;
    const { error } = await admin.from("campaign_monitoring_runs").insert({
      campaign_id: campaign.id,
      business_id: campaign.business_id,
      user_id: campaign.created_by,
      status: "queued",
      scheduled_at: now.toISOString(),
    });
    if (!error) queued++;
    else if (!String(error.code ?? "").includes("23505"))
      console.error("Could not queue campaign monitoring", campaign.id, error.message);
  }

  // Recover abandoned workers before claiming queued runs.
  const { data: expiredRuns, error: expiredError } = await admin
    .from("campaign_monitoring_runs")
    .select("id")
    .eq("status", "processing")
    .lt("lease_expires_at", now.toISOString())
    .limit(20);
  if (expiredError) throw new Error("Expired campaign monitoring leases could not be recovered.");
  for (const expired of expiredRuns ?? []) {
    await admin.from("campaign_monitoring_runs").update({
      status: "queued",
      scheduled_at: now.toISOString(),
      started_at: null,
      lease_expires_at: null,
      error_message: "Recovered after a background worker lease expired.",
      updated_at: now.toISOString(),
    }).eq("id", expired.id).eq("status", "processing");
  }

  const { data: runs, error: runsError } = await admin
    .from("campaign_monitoring_runs")
    .select("id,campaign_id,business_id,user_id,scheduled_at")
    .eq("status", "queued")
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(8);
  if (runsError) throw new Error("Queued campaign monitoring runs could not be loaded.");

  let completed = 0;
  let paused = 0;
  for (const run of runs ?? []) {
    const startedAt = new Date().toISOString();
    const { data: claimed } = await admin.from("campaign_monitoring_runs")
      .update({ status: "processing", started_at: startedAt, lease_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(), updated_at: startedAt })
      .eq("id", run.id).eq("status", "queued").select("id").maybeSingle();
    if (!claimed) continue;

    let externalPauseConfirmed = false;
    try {
      const [{ data: campaign, error: campaignError }, { data: business, error: businessError }, { data: permission }] = await Promise.all([
        admin.from("campaigns").select("*").eq("id", run.campaign_id).maybeSingle(),
        admin.from("businesses").select("id,owner_id,name,business_type,description,location,website,products,pricing,target_customers,goals,challenges").eq("id", run.business_id).maybeSingle(),
        admin.from("campaign_agent_permissions").select("monitoring_enabled,allow_agent_pause").eq("business_id", run.business_id).maybeSingle(),
      ]);
      if (campaignError || businessError || !campaign || !business) throw new Error("Campaign or business context could not be loaded.");
      if (campaign.status !== "active" || permission?.monitoring_enabled === false) {
        await admin.from("campaign_monitoring_runs").update({ status: "completed", decision: "continue", analysis: { summary: "Monitoring skipped because the campaign is no longer active or monitoring is disabled." }, completed_at: new Date().toISOString(), lease_expires_at: null, updated_at: new Date().toISOString() }).eq("id", run.id);
        continue;
      }

      const today = new Date();
      const recentStart = new Date(today.getTime() - 7 * 86400000).toISOString().slice(0, 10);
      const previousStart = new Date(today.getTime() - 14 * 86400000).toISOString().slice(0, 10);
      const yesterday = new Date(today.getTime() - 86400000).toISOString().slice(0, 10);
      const { data: rows, error: metricsError } = await admin.from("campaign_performance")
        .select("date,impressions,reach,clicks,landing_page_views,spend_minor,results,result_type,frequency,cost_per_result_minor")
        .eq("campaign_id", campaign.id).gte("date", previousStart).lte("date", yesterday).order("date", { ascending: true });
      if (metricsError) throw new Error("Campaign performance history could not be loaded.");
      const allMetrics = (rows ?? []) as MetricRow[];
      const recentRows = allMetrics.filter((row) => row.date >= recentStart);
      const previousRows = allMetrics.filter((row) => row.date < recentStart);
      const metrics = { recent: summarize(recentRows), previous: summarize(previousRows), recentDays: recentRows.length, previousDays: previousRows.length };
      const metricsSnapshot = { ...metrics, currency: campaign.currency ?? config.currency, currencyPrecision: config.currency_precision, window: { recentStart, yesterday, previousStart } };

      if (!allMetrics.length || metrics.recent.impressions === 0 && metrics.previous.impressions === 0) {
        const analysis = { decision: "insufficient_data", confidence: 0, summary: "There is not enough synced campaign data to make a responsible intervention.", reason: "Wait for Meta to report delivery and performance before evaluating this campaign.", observations: [], recommendedNextStep: "Kaliza will check again during the next monitoring cycle." };
        await admin.from("campaign_monitoring_runs").update({ status: "completed", decision: "insufficient_data", metrics_snapshot: metricsSnapshot, analysis, completed_at: new Date().toISOString(), lease_expires_at: null, updated_at: new Date().toISOString() }).eq("id", run.id);
        await admin.from("campaigns").update({ last_agent_monitor_at: new Date().toISOString() }).eq("id", campaign.id);
        completed++;
        continue;
      }

      const result = await analyzeCampaign({
        campaign: { id: campaign.id, name: campaign.name, objective: campaign.objective, budget_minor: campaign.budget_minor, reserved_minor: campaign.reserved_minor, currency: campaign.currency, manually_paused: campaign.manually_paused },
        business,
        metrics: { ...metrics, recentDays: recentRows.length, previousDays: previousRows.length },
      });
      let decision = result.analysis.decision;
      let status = decision === "approval_required" ? "approval_required" : "completed";
      let approvalStatus = decision === "approval_required" ? "pending" : "not_required";
      let actionTaken: string | null = null;
      const canPause = permission?.allow_agent_pause !== false;
      if (decision === "pause" && result.analysis.confidence >= 0.85 && canPause && !campaign.manually_paused) {
        await pauseAndVerifyCampaign(campaign, run.id);
        externalPauseConfirmed = true;
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason: "Kaliza campaign agent paused the campaign to protect remaining advertising funds.",
        });
        if (releaseError) throw new Error("Meta confirmed the pause, but the unused advertising reservation could not be released.");
        const { error: updateError } = await admin.from("campaigns").update({
          status: "paused",
          pause_reason: "agent_protection:underperformance",
          updated_at: new Date().toISOString(),
          last_agent_monitor_at: new Date().toISOString(),
        }).eq("id", campaign.id).eq("status", "active");
        if (updateError) throw new Error("Meta paused the campaign, but Kaliza could not save its local status.");
        actionTaken = "paused";
        paused++;
        await admin.from("campaign_optimization_events").insert({
          business_id: campaign.business_id,
          campaign_id: campaign.id,
          action: "pause",
          reason: result.analysis.reason || "Campaign agent determined that continued spend presents a material risk.",
          metrics: metricsSnapshot,
          status: "succeeded",
        });
      } else if (decision === "pause") {
        decision = "approval_required";
        status = "approval_required";
        approvalStatus = "pending";
        result.analysis.proposedAction = { type: "pause", reason: result.analysis.reason, requiresOwnerApproval: true };
        result.analysis.recommendedNextStep = !canPause
          ? "Review and approve this pause recommendation. Automatic campaign pausing is disabled in your agent permissions."
          : campaign.manually_paused
            ? "This campaign has a manual pause lock. Review the recommendation without overriding the owner's control."
            : "Review and approve this pause recommendation. The agent did not meet the confidence threshold for an automatic pause.";
      }

      const completedAt = new Date().toISOString();
      const { error: saveError } = await admin.from("campaign_monitoring_runs").update({
        status,
        decision,
        approval_status: approvalStatus,
        proposed_action: decision === "pause" ? { type: "pause", reason: result.analysis.reason, requiresOwnerApproval: approvalStatus === "pending" } : result.analysis.proposedAction,
        metrics_snapshot: metricsSnapshot,
        analysis: result.analysis,
        action_taken: actionTaken,
        provider_model: result.model,
        provider_request_id: result.requestId,
        provider_cost_usd: result.providerCostUsd,
        completed_at: completedAt,
        lease_expires_at: null,
        updated_at: completedAt,
      }).eq("id", run.id);
      if (saveError) throw new Error("Campaign monitoring analysis could not be saved.");
      await admin.from("campaigns").update({ last_agent_monitor_at: completedAt }).eq("id", campaign.id);
      const observationText = result.analysis.observations.length
        ? " Observed: " + result.analysis.observations.slice(0, 4).join(" ")
        : "";
      const nextStepText = result.analysis.recommendedNextStep
        ? " Next: " + result.analysis.recommendedNextStep
        : "";
      const reportBody = actionTaken === "paused"
        ? result.analysis.summary + observationText + " Kaliza paused the campaign after verifying the status with Meta." + nextStepText
        : approvalStatus === "pending"
          ? result.analysis.summary + observationText + " Your review is required before a material change." + nextStepText
          : result.analysis.summary + observationText + nextStepText;
      await notifyKalizaUser({
        admin,
        userId: campaign.created_by,
        businessId: campaign.business_id,
        category: "campaign",
        title: actionTaken === "paused" ? "Kaliza paused a campaign to protect your budget" : approvalStatus === "pending" ? "Campaign review needs your approval" : "Campaign monitoring update",
        body: reportBody.slice(0, 1800),
        idempotencyKey: "campaign-monitor:" + run.id + ":report",
      });
      completed++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Campaign monitoring failed.";
      const failedAt = new Date();
      await admin.from("campaign_monitoring_runs").update({
        status: externalPauseConfirmed ? "needs_attention" : "failed",
        execution_error: externalPauseConfirmed ? message.slice(0, 1000) : null,
        error_message: message.slice(0, 1000),
        lease_expires_at: null,
        updated_at: failedAt.toISOString(),
      }).eq("id", run.id);
      // Back off failed analyses; an externally confirmed pause is held for reconciliation.
      if (!externalPauseConfirmed) await admin.from("campaigns").update({
        last_agent_monitor_at: new Date(failedAt.getTime() - intervalHours * 3600000 + 15 * 60000).toISOString(),
      }).eq("id", run.campaign_id).eq("status", "active");
      console.error("Campaign monitoring run failed", run.id, error);
    }
  }
  return { queued, completed, paused, skipped: false as const };
}
