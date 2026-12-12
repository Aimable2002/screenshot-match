import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyKalizaUser } from "./notifications.server";

type JsonObject = Record<string, unknown>;
type Finding = {
  title: string;
  summary: string;
  hypothesis: string;
  recommendedAction: string;
  category: string;
  priority: number;
  confidence: number;
  evidenceType: "business_context" | "provider_observation" | "external_research" | "owner_input" | "hypothesis";
  evidenceSummary: string;
};
type ResearchCitation = { title: string; url: string; content?: string };
type ResearchResult = {
  text: string;
  citations: ResearchCitation[];
  model: string;
  requestId: string | null;
  providerCost: number | null;
  inputTokens: number;
  outputTokens: number;
};

const CHECKUP_TITLE = "Kaliza daily intelligence";
const CHECKUP_INPUT_PREFIX = "Kaliza proactive business intelligence checkup";

function localDay(timeZone: string, date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dailyTaskId(businessId: string, day: string) {
  const hex = createHash("sha256")
    .update("kaliza-proactive-checkup:" + businessId + ":" + day)
    .digest("hex")
    .slice(0, 32)
    .split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const value = hex.join("");
  return value.slice(0, 8) + "-" + value.slice(8, 12) + "-" + value.slice(12, 16) + "-" + value.slice(16, 20) + "-" + value.slice(20);
}

function safeJsonObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function parseFindings(text: string): Finding[] {
  const normalized = text.trim().replace(/^\u0060{3}(?:json)?\s*/i, "").replace(/\s*\u0060{3}$/i, "");
  const start = normalized.indexOf("{");
  const end = normalized.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The intelligence response did not contain a valid JSON report.");
  const parsed = JSON.parse(normalized.slice(start, end + 1)) as { findings?: unknown };
  if (!Array.isArray(parsed.findings)) throw new Error("The intelligence report did not contain a findings list.");
  return parsed.findings.slice(0, 5).flatMap((raw): Finding[] => {
    const item = safeJsonObject(raw);
    const title = typeof item["title"] === "string" ? item["title"].trim().slice(0, 160) : "";
    const summary = typeof item["summary"] === "string" ? item["summary"].trim().slice(0, 1800) : "";
    const hypothesis = typeof item["hypothesis"] === "string" ? item["hypothesis"].trim().slice(0, 2500) : "";
    const recommendedAction = typeof item["recommendedAction"] === "string" ? item["recommendedAction"].trim().slice(0, 2500) : "";
    if (title.length < 3 || summary.length < 10 || hypothesis.length < 10 || recommendedAction.length < 5) return [];
    const evidenceTypes = ["business_context", "provider_observation", "external_research", "owner_input", "hypothesis"] as const;
    const evidenceType = evidenceTypes.includes(item["evidenceType"] as typeof evidenceTypes[number])
      ? item["evidenceType"] as Finding["evidenceType"]
      : "hypothesis";
    const priorityValue = Number(item["priority"]);
    const confidenceValue = Number(item["confidence"]);
    return [{
      title,
      summary,
      hypothesis,
      recommendedAction,
      category: typeof item["category"] === "string" ? item["category"].trim().slice(0, 80) || "growth" : "growth",
      priority: Number.isFinite(priorityValue) ? Math.max(1, Math.min(5, Math.round(priorityValue))) : 3,
      confidence: Number.isFinite(confidenceValue) ? Math.max(0, Math.min(1, confidenceValue)) : 0.5,
      evidenceType,
      evidenceSummary: typeof item["evidenceSummary"] === "string" ? item["evidenceSummary"].trim().slice(0, 2500) : summary,
    }];
  });
}

async function runResearch(input: { prompt: string; apiKey: string }): Promise<ResearchResult> {
  const response = await fetch("https://openrouter.ai/api/v1/responses", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + input.apiKey,
      "Content-Type": "application/json",
      ...(process.env["KALIZA_APP_URL"] ? { "HTTP-Referer": process.env["KALIZA_APP_URL"] } : {}),
      "X-Title": "Kaliza Proactive Business Intelligence",
    },
    body: JSON.stringify({
      model: "openrouter/auto",
      input: input.prompt,
      tools: [{
        type: "openrouter:web_search",
        parameters: { engine: "perplexity", search_context_size: "medium" },
      }],
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("OpenRouter proactive research failed (" + response.status + "): " + detail.slice(0, 300));
  }
  const payload = await response.json() as {
    id?: string;
    model?: string;
    output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string; annotations?: unknown[] }> }>;
    output_text?: string;
    usage?: { input_tokens?: number; output_tokens?: number; cost?: number };
  };
  const textParts: string[] = [];
  const citations: ResearchCitation[] = [];
  for (const item of payload.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part.type === "output_text" && part.text) textParts.push(part.text);
      for (const raw of part.annotations ?? []) {
        const annotation = safeJsonObject(raw);
        const citation = safeJsonObject(annotation["url_citation"]);
        const url = typeof citation["url"] === "string" ? citation["url"] : "";
        if (url) citations.push({
          title: typeof citation["title"] === "string" ? citation["title"] : url,
          url,
          ...(typeof citation["content"] === "string" ? { content: citation["content"].slice(0, 500) } : {}),
        });
      }
    }
  }
  const text = (textParts.join("\n") || payload.output_text || "").trim();
  if (!text) throw new Error("OpenRouter returned an empty proactive intelligence report.");
  const cost = payload.usage?.cost;
  return {
    text,
    citations: Array.from(new Map(citations.map((item) => [item.url, item])).values()).slice(0, 12),
    model: payload.model ?? "openrouter/auto",
    requestId: payload.id ?? null,
    providerCost: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
    inputTokens: Math.max(0, Number(payload.usage?.input_tokens ?? 0)),
    outputTokens: Math.max(0, Number(payload.usage?.output_tokens ?? 0)),
  };
}

async function loadBusinessEvidence(admin: SupabaseClient, businessId: string) {
  const [
    businessResult,
    knowledgeResult,
    campaignsResult,
    opportunitiesResult,
    experimentsResult,
    learningResult,
  ] = await Promise.all([
    admin.from("businesses")
      .select("id,owner_id,name,business_type,description,location,website,products,pricing,target_customers,goals,challenges,brand_preferences,created_at,updated_at")
      .eq("id", businessId).maybeSingle(),
    admin.from("business_knowledge")
      .select("category,knowledge_key,value,confidence,fact_status,source_type,updated_at")
      .eq("business_id", businessId).in("fact_status", ["confirmed", "assumption", "needs_confirmation"])
      .order("updated_at", { ascending: false }).limit(60),
    admin.from("campaigns")
      .select("id,name,objective,status,budget_minor,reserved_minor,currency,created_at,last_synced_at")
      .eq("business_id", businessId).order("updated_at", { ascending: false }).limit(12),
    admin.from("growth_opportunities")
      .select("title,summary,hypothesis,recommended_action,category,priority,confidence,status,updated_at")
      .eq("business_id", businessId).not("status", "in", "(dismissed,implemented)")
      .order("priority", { ascending: false }).limit(20),
    admin.from("growth_experiments")
      .select("title,hypothesis,experiment_type,success_metric,status,outcome,evidence_summary,confidence,updated_at")
      .eq("business_id", businessId).order("updated_at", { ascending: false }).limit(20),
    admin.from("business_learning_patterns")
      .select("experiment_type,evidence_source,sample_size,positive_rate,average_confidence,refreshed_at,expires_at")
      .eq("business_id", businessId).gt("expires_at", new Date().toISOString()).limit(20),
  ]);
  if (businessResult.error || !businessResult.data) throw new Error("Business context could not be loaded for proactive intelligence.");
  for (const result of [knowledgeResult, campaignsResult, opportunitiesResult, experimentsResult, learningResult]) {
    if (result.error) throw new Error("Existing business intelligence evidence could not be loaded.");
  }
  const business = businessResult.data;
  const { data: performance, error: performanceError } = await admin
    .from("campaign_performance")
    .select("date,impressions,reach,clicks,landing_page_views,spend_minor,results,result_type,frequency,cost_per_result_minor")
    .eq("business_id", businessId)
    .gte("date", new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10))
    .order("date", { ascending: false }).limit(120);
  if (performanceError) throw new Error("Campaign performance evidence could not be loaded.");
  const shared = business.business_type
    ? await admin.from("intelligence_patterns")
      .select("business_type_key,campaign_objective,metric_key,sample_businesses,sample_campaigns,sample_days,lower_quartile,median_value,upper_quartile,period_start,period_end,expires_at")
      .eq("business_type_key", business.business_type.trim().toLowerCase())
      .eq("published", true).gt("expires_at", new Date().toISOString()).limit(20)
    : { data: [], error: null };
  if (shared.error) throw new Error("Eligible shared intelligence could not be loaded.");
  return {
    business,
    businessKnowledge: knowledgeResult.data ?? [],
    recentCampaigns: campaignsResult.data ?? [],
    recentCampaignPerformance: performance ?? [],
    existingOpportunities: opportunitiesResult.data ?? [],
    recentExperiments: experimentsResult.data ?? [],
    businessLearningPatterns: learningResult.data ?? [],
    eligibleSharedBenchmarks: shared.data ?? [],
  };
}

function buildPrompt(evidence: Awaited<ReturnType<typeof loadBusinessEvidence>>, day: string) {
  return [
    "You are Kaliza, a proactive business intelligence partner. Your role is to help this specific business understand its current position, discover meaningful opportunities or risks, and decide what to do next. You are not an advertising platform. Advertising is only one possible execution channel.",
    "Today: " + day,
    "Review the supplied business context, owner-confirmed and tentative knowledge, previous opportunities, experiments, learning patterns, recent campaign evidence, and eligible aggregated benchmarks. Use web search to investigate material market, customer, competitor, regulatory, pricing, or industry changes relevant to this business.",
    "Prioritize new information and meaningful changes since previous work. Do not repeat existing opportunities unless there is materially new evidence. Do not invent facts, named competitors, customer sentiment, market statistics, campaign results, or sources. Clearly distinguish observed evidence from hypotheses. If the business profile is incomplete, identify only the most important missing context rather than fabricating a strategy.",
    "Do not initiate external actions, spend money, publish content, contact people, or change campaigns. Recommend actions only. Prefer opportunities that can be tested with a clear low-risk next step. Avoid generic motivational advice and generic marketing tips.",
    "Return only valid JSON with this exact shape: {\"findings\":[{\"title\":string,\"summary\":string,\"hypothesis\":string,\"recommendedAction\":string,\"category\":string,\"priority\":1-5,\"confidence\":0-1,\"evidenceType\":\"business_context\"|\"provider_observation\"|\"external_research\"|\"owner_input\"|\"hypothesis\",\"evidenceSummary\":string}]}. Return an empty findings array if nothing materially useful is new. Maximum 5 findings. Confidence must reflect evidence quality, not certainty of the opportunity.",
    "BUSINESS EVIDENCE:\n" + JSON.stringify(evidence),
  ].join("\n\n");
}

async function saveFinding(
  admin: SupabaseClient,
  input: { businessId: string; userId: string; day: string; finding: Finding; index: number; citations: ResearchCitation[] },
) {
  const key = "proactive:" + input.businessId + ":" + input.day + ":" + input.index + ":" +
    createHash("sha256").update(input.finding.title.toLowerCase()).digest("hex").slice(0, 12);
  const { data: existing, error: lookupError } = await admin.from("growth_opportunities")
    .select("id,title,status").eq("idempotency_key", key).maybeSingle();
  if (lookupError) throw new Error("Existing proactive findings could not be checked.");
  if (existing) return existing;
  const { data, error } = await admin.from("growth_opportunities").insert({
    business_id: input.businessId,
    created_by: input.userId,
    idempotency_key: key,
    title: input.finding.title,
    summary: input.finding.summary,
    hypothesis: input.finding.hypothesis,
    recommended_action: input.finding.recommendedAction,
    category: input.finding.category,
    priority: input.finding.priority,
    confidence: input.finding.confidence,
    evidence_type: input.finding.evidenceType,
    evidence_summary: input.finding.evidenceSummary,
    evidence: {
      source: "proactive_business_checkup",
      checked_on: input.day,
      citations: input.citations,
    },
  }).select("id,title,status").single();
  if (error || !data) {
    if (error?.code === "23505") {
      const { data: replay } = await admin.from("growth_opportunities")
        .select("id,title,status").eq("idempotency_key", key).maybeSingle();
      if (replay) return replay;
    }
    throw new Error("A proactive business finding could not be saved.");
  }
  return data;
}

async function processBusiness(admin: SupabaseClient, business: { id: string; owner_id: string; name: string }, config: JsonObject, day: string) {
  const requestId = dailyTaskId(business.id, day);
  const taskInput = CHECKUP_INPUT_PREFIX + " | " + day;
  let { data: task, error: taskLookupError } = await admin.from("agent_tasks")
    .select("id,status,reservation_id,reserved_credits,updated_at,result_text")
    .eq("business_id", business.id).eq("user_id", business.owner_id).eq("request_id", requestId).maybeSingle();
  if (taskLookupError) throw new Error("Daily checkup history could not be loaded.");
  if (!task) {
    let { data: conversation } = await admin.from("business_conversations")
      .select("id").eq("business_id", business.id).eq("user_id", business.owner_id)
      .eq("title", CHECKUP_TITLE).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (!conversation) {
      const { data: createdConversation, error: conversationError } = await admin.from("business_conversations")
        .insert({ business_id: business.id, user_id: business.owner_id, title: CHECKUP_TITLE })
        .select("id").single();
      if (conversationError || !createdConversation) throw new Error("The proactive intelligence workspace could not be initialized.");
      conversation = createdConversation;
    }
    const { data: createdTask, error: createError } = await admin.from("agent_tasks").insert({
      id: requestId,
      business_id: business.id,
      user_id: business.owner_id,
      conversation_id: conversation.id,
      request_id: requestId,
      status: "queued",
      input_text: taskInput,
      reserved_credits: 0,
    }).select("id,status,reservation_id,reserved_credits,updated_at,result_text").single();
    if (createError || !createdTask) {
      if (createError?.code === "23505") return { status: "already_claimed" as const };
      throw new Error("The daily proactive checkup could not be queued.");
    }
    task = createdTask;
  }
  if (task.status === "completed" || task.status === "needs_attention") return { status: task.status as string };
  const resumedFromCredits = task.result_text === "waiting_for_credits";
  if (task.status === "processing") {
    const ageMs = Date.now() - new Date(task.updated_at).getTime();
    if (ageMs > 20 * 60_000) {
      if (!task.reservation_id) {
        await admin.from("agent_tasks").update({ status: "queued", updated_at: new Date().toISOString() }).eq("id", requestId).eq("status", "processing");
        return { status: "queued" as const };
      }
      await admin.from("agent_tasks").update({ status: "needs_attention", error_code: "proactive_worker_interrupted", result_text: "The background checkup exceeded its worker lease after reserving credits. The reservation is held for reconciliation.", completed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", requestId).eq("status", "processing");
      return { status: "needs_attention" as const };
    }
    return { status: "processing" as const };
  }

  const claimedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await admin.from("agent_tasks").update({ status: "processing", updated_at: claimedAt })
    .eq("id", requestId).eq("status", "queued").select("id").maybeSingle();
  if (claimError || !claimed) return { status: "already_claimed" as const };

  const maxReservation = Math.max(1, Number(config["ai_max_reservation_credits"] ?? 50));
  const { data: reservationId, error: reserveError } = await admin.rpc("kaliza_reserve_ai_credits", {
    p_user_id: business.owner_id,
    p_business_id: business.id,
    p_task_id: requestId,
    p_amount: maxReservation,
  });
  if (reserveError || !reservationId) {
    // Keep the durable task queued. The next scheduled maintenance pass retries after
    // the owner receives or purchases more AI credits; no work is started without a reserve.
    await admin.from("agent_tasks").update({ status: "queued", result_text: "waiting_for_credits", updated_at: new Date().toISOString() }).eq("id", requestId).eq("status", "processing");
    const reason = String(reserveError?.message ?? "").toLowerCase();
    if (reason.includes("insufficient") || reason.includes("depleted") || reason.includes("outstanding usage debt")) {
      await notifyKalizaUser({
        admin,
        userId: business.owner_id,
        businessId: business.id,
        category: "intelligence",
        title: "Daily intelligence checkup is waiting for AI credits",
        body: "Kaliza has queued your business checkup but has not started it because your AI credit balance is unavailable. The checkup will resume automatically when credits become available.",
        idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":waiting-for-credits",
      });
    }
    return { status: "waiting_for_credits" as const };
  }
  const { data: reservation, error: reservationError } = await admin.from("ai_credit_reservations")
    .select("reserved_credits").eq("id", reservationId).eq("user_id", business.owner_id).maybeSingle();
  if (reservationError || !reservation) {
    await admin.from("agent_tasks").update({ status: "needs_attention", error_code: "proactive_reservation_missing", updated_at: new Date().toISOString(), completed_at: new Date().toISOString() }).eq("id", requestId);
    return { status: "needs_attention" as const };
  }
  const reservedCredits = Number(reservation.reserved_credits);
  const { error: reservationSaveError } = await admin.from("agent_tasks").update({
    reservation_id: reservationId,
    reserved_credits: reservedCredits,
    updated_at: new Date().toISOString(),
  }).eq("id", requestId).eq("status", "processing");
  if (reservationSaveError) throw new Error("The proactive checkup could not attach its AI credit reservation.");

  try {
    const evidence = await loadBusinessEvidence(admin, business.id);
    const research = await runResearch({
      apiKey: process.env["OPENROUTER_API_KEY"] ?? "",
      prompt: buildPrompt(evidence, day),
    });
    let findings: Finding[] = [];
    let findingsParseFailed = false;
    try { findings = parseFindings(research.text); } catch { findingsParseFailed = true; }
    if (research.providerCost === null) {
      await admin.from("agent_tasks").update({
        status: "needs_attention",
        error_code: "proactive_provider_cost_unknown",
        result_text: "OpenRouter returned a report but did not provide a billable usage cost. The reservation remains held for reconciliation.",
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      }).eq("id", requestId);
      await notifyKalizaUser({
        admin,
        userId: business.owner_id,
        businessId: business.id,
        category: "intelligence",
        title: "Daily intelligence checkup needs reconciliation",
        body: "Kaliza received a research result but could not verify its provider usage cost. No external action was taken. Reserved AI credits remain held while the usage is reconciled.",
        idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":cost-reconciliation",
      });
      return { status: "needs_attention" as const };
    }
    const markup = Math.max(1, Number(config["ai_retail_markup"] ?? 3));
    const creditValue = Math.max(0.000001, Number(config["ai_credit_value_usd"] ?? 0.01));
    const retailValue = research.providerCost * markup;
    const actualCredits = research.providerCost === 0 ? 0 : Math.max(1, Math.ceil(retailValue / creditValue));
    const { error: settleError } = await admin.rpc("kaliza_settle_ai_credits_with_metadata", {
      p_reservation_id: reservationId,
      p_actual_credits: actualCredits,
      p_provider_model: research.model,
      p_provider_request_id: research.requestId,
      p_input_tokens: research.inputTokens,
      p_output_tokens: research.outputTokens,
      p_provider_cost_usd: research.providerCost,
      p_retail_value_usd: retailValue,
      p_task_type: "proactive_business_checkup",
      p_metadata: {
        checked_on: day,
        citations: research.citations,
        reserved_credits: reservedCredits,
        findings_count: findings.length,
      },
    });
    if (settleError) {
      await admin.from("agent_tasks").update({
        status: "needs_attention",
        error_code: "proactive_credit_settlement_failed",
        result_text: "The report was generated but its provider usage could not be settled. The reservation remains available for reconciliation.",
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      }).eq("id", requestId);
      await notifyKalizaUser({
        admin,
        userId: business.owner_id,
        businessId: business.id,
        category: "intelligence",
        title: "Daily intelligence checkup needs reconciliation",
        body: "Kaliza completed research but could not settle the provider-reported usage through the AI credit ledger. No external action was taken. The reservation is held for reconciliation.",
        idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":settlement-reconciliation",
      });
      return { status: "needs_attention" as const };
    }
    if (findingsParseFailed) {
      await admin.from("agent_tasks").update({
        status: "needs_attention",
        error_code: "proactive_report_parse_failed",
        result_text: "Research completed and provider usage was settled, but the response could not be safely converted into opportunity records. No external action was taken.",
        actual_credits: actualCredits,
        provider_model: research.model,
        provider_request_id: research.requestId,
        provider_cost_usd: research.providerCost,
        input_tokens: research.inputTokens,
        output_tokens: research.outputTokens,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", requestId);
      await notifyKalizaUser({
        admin,
        userId: business.owner_id,
        businessId: business.id,
        category: "intelligence",
        title: "Your daily intelligence checkup needs review",
        body: "Kaliza completed its research, but could not safely structure the findings. No external action was taken. Open Kaliza to continue the review.",
        idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":parse-review",
      });
      return { status: "needs_attention" as const };
    }

    const saved = [];
    for (let index = 0; index < findings.length; index++) {
      saved.push(await saveFinding(admin, {
        businessId: business.id,
        userId: business.owner_id,
        day,
        finding: findings[index]!,
        index,
        citations: research.citations,
      }));
    }
    const completedAt = new Date().toISOString();
    const report = findings.length
      ? findings.map((finding, index) => (index + 1) + ". " + finding.title + " — " + finding.summary + " Next: " + finding.recommendedAction).join("\n\n")
      : "Kaliza completed today's business intelligence checkup and found no new material opportunity or risk requiring your attention.";
    const { data: taskConversation } = await admin.from("agent_tasks")
      .select("conversation_id").eq("id", requestId).maybeSingle();
    if (!taskConversation?.conversation_id) throw new Error("The proactive report conversation could not be resolved.");
    const { error: messageSaveError } = await admin.from("business_messages").insert({
      conversation_id: taskConversation.conversation_id,
      business_id: business.id,
      user_id: business.owner_id,
      task_id: requestId,
      role: "assistant",
      content: report.slice(0, 12000),
      provider_model: research.model,
      provider_request_id: research.requestId,
      input_tokens: research.inputTokens,
      output_tokens: research.outputTokens,
      provider_cost_usd: research.providerCost,
    });
    if (messageSaveError) throw new Error("The proactive intelligence report could not be saved to the agent conversation.");
    await admin.from("business_conversations").update({ updated_at: completedAt })
      .eq("id", taskConversation.conversation_id).eq("business_id", business.id).eq("user_id", business.owner_id);
    await admin.from("agent_tasks").update({
      status: "completed",
      result_text: report,
      actual_credits: actualCredits,
      provider_model: research.model,
      provider_request_id: research.requestId,
      provider_cost_usd: research.providerCost,
      input_tokens: research.inputTokens,
      output_tokens: research.outputTokens,
      completed_at: completedAt,
      updated_at: completedAt,
    }).eq("id", requestId);

    if (findings.length) {
      const top = findings.slice(0, 3).map((finding, index) =>
        (index + 1) + ". " + finding.title + ": " + finding.summary + " Suggested next step: " + finding.recommendedAction
      ).join("\n\n");
      await notifyKalizaUser({
        admin,
        userId: business.owner_id,
        businessId: business.id,
        category: "intelligence",
        title: "Kaliza found something worth your attention",
        body: ("Your daily business intelligence checkup for " + business.name + " found " + findings.length +
          " actionable insight(s).\n\n" + top + "\n\nOpen Kaliza to review the evidence and decide what to do next.").slice(0, 1800),
        idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":findings",
      });
    } else if (resumedFromCredits) {
      await notifyKalizaUser({
        admin,
        userId: business.owner_id,
        businessId: business.id,
        category: "intelligence",
        title: "Your daily intelligence checkup has resumed",
        body: "Kaliza completed the business checkup after AI credits became available. No new material opportunity or risk requires your attention today.",
        idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":resumed",
      });
    }
    return { status: "completed" as const, findings: saved.length, credits: actualCredits };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The proactive checkup failed.";
    console.error("Daily proactive business checkup failed", error);
    await admin.from("agent_tasks").update({
      status: "needs_attention",
      error_code: "proactive_checkup_failed",
      result_text: "Kaliza could not safely finish this business checkup. No external action was taken. Please try again later or contact support if this continues.",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", requestId);
    await notifyKalizaUser({
      admin,
      userId: business.owner_id,
      businessId: business.id,
      category: "intelligence",
      title: "Daily intelligence checkup needs review",
      body: "Kaliza could not safely finish today's business intelligence checkup. No external action was taken. The task has been held for review rather than silently retried or charged again.",
      idempotencyKey: "proactive-checkup:" + business.id + ":" + day + ":worker-review",
    });
    throw error;
  }
}

export async function runProactiveBusinessCheckups(admin: SupabaseClient) {
  const { data: config, error: configError } = await admin.from("platform_config")
    .select("agent_enabled,ai_max_reservation_credits,ai_retail_markup,ai_credit_value_usd,server_timezone")
    .eq("id", true).single();
  if (configError || !config) throw new Error("Proactive business intelligence configuration is unavailable.");
  if (!config.agent_enabled || !process.env["OPENROUTER_API_KEY"]) {
    return { businessesChecked: 0, findings: 0, waitingForCredits: 0, skipped: true as const };
  }
  const day = localDay(config.server_timezone || "Africa/Kigali");
  const { data: businesses, error: businessError } = await admin.from("businesses")
    .select("id,owner_id,name").order("updated_at", { ascending: false }).limit(500);
  if (businessError) throw new Error("Businesses could not be loaded for proactive checkups.");
  const businessRows = businesses ?? [];
  if (!businessRows.length) return { businessesChecked: 0, findings: 0, waitingForCredits: 0, skipped: false as const };
  const requestIds = businessRows.map((business) => dailyTaskId(business.id, day));
  const { data: existingTasks, error: existingTasksError } = await admin.from("agent_tasks")
    .select("business_id,request_id,status,updated_at")
    .in("request_id", requestIds);
  if (existingTasksError) throw new Error("Today's proactive checkup queue could not be inspected.");
  const tasksByBusiness = new Map((existingTasks ?? []).map((task) => [task.business_id, task]));
  const now = Date.now();
  const candidates = businessRows.filter((business) => {
    const task = tasksByBusiness.get(business.id);
    if (!task || task.status === "queued") return true;
    return task.status === "processing" && now - new Date(task.updated_at).getTime() > 20 * 60_000;
  }).sort((a, b) => {
    const taskA = tasksByBusiness.get(a.id);
    const taskB = tasksByBusiness.get(b.id);
    if (!taskA) return taskB ? -1 : 0;
    if (!taskB) return 1;
    return new Date(taskA.updated_at).getTime() - new Date(taskB.updated_at).getTime();
  }).slice(0, 8);
  let businessesChecked = 0;
  let findings = 0;
  let waitingForCredits = 0;
  let failed = 0;
  for (let index = 0; index < candidates.length; index += 4) {
    const batch = candidates.slice(index, index + 4);
    const outcomes = await Promise.all(batch.map(async (business) => {
      try {
        return await processBusiness(admin, business, config as unknown as JsonObject, day);
      } catch (error) {
        console.error("Kaliza proactive business checkup failed", business.id, error);
        return { status: "failed" as const };
      }
    }));
    for (const result of outcomes) {
      if (result.status === "completed") {
        businessesChecked++;
        findings += Number("findings" in result ? result.findings : 0);
      } else if (result.status === "waiting_for_credits") waitingForCredits++;
      else if (result.status === "failed") failed++;
    }
  }
  return { businessesChecked, findings, waitingForCredits, failed, skipped: false as const };
}
