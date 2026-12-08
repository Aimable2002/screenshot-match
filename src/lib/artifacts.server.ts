import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { createOpenRouterEmbedding, vectorLiteral } from "./embeddings.server";
import { notifyKalizaUser } from "./notifications.server";

const bucket = "business-artifacts";

class ArtifactProviderOutcomeUnknown extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactProviderOutcomeUnknown";
  }
}

function textFromResponse(payload: {
  output_text?: string;
  output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
}) {
  if (payload.output_text?.trim()) return payload.output_text.trim();
  return (payload.output ?? [])
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === "output_text" && part.text)
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
}
async function extractArtifact(
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
  maxTextChars: number,
  maxOutputTokens: number,
  userId: string,
  inputRate: number,
  outputRate: number,
) {
  const base64 = Buffer.from(bytes).toString("base64");
  const instruction =
    "Read this business document and extract useful information for its owner. Return a concise structured summary with sections: business facts, products/services, pricing, target customers, operations, brand/marketing guidance, dates and commitments. Separate explicit facts from assumptions. Preserve important numbers and short source quotations. Do not invent missing information. Output plain text.";
  let content: Record<string, unknown>[];
  if (mimeType === "application/pdf") {
    content = [
      { type: "input_text", text: instruction },
      {
        type: "input_file",
        filename: fileName,
        file_data: "data:application/pdf;base64," + base64,
      },
    ];
  } else if (mimeType.startsWith("image/")) {
    content = [
      { type: "input_text", text: instruction },
      { type: "input_image", image_url: "data:" + mimeType + ";base64," + base64 },
    ];
  } else {
    const raw = new TextDecoder().decode(bytes).slice(0, maxTextChars);
    content = [
      { type: "input_text", text: instruction + "\n\nFILE: " + fileName + "\n\nCONTENT:\n" + raw },
    ];
  }
  let response: Response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/responses", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
        "Content-Type": "application/json",
        ...(process.env["KALIZA_APP_URL"] ? { "HTTP-Referer": process.env["KALIZA_APP_URL"] } : {}),
        "X-Title": "Kaliza",
      },
      body: JSON.stringify({
        model: "openrouter/auto",
        input: [{ role: "user", content }],
        max_output_tokens: maxOutputTokens,
        user: userId,
      }),
      signal: AbortSignal.timeout(90000),
    });
  } catch {
    throw new ArtifactProviderOutcomeUnknown(
      "OpenRouter did not confirm whether document extraction was accepted. Reserved credits remain held for reconciliation.",
    );
  }
  if (!response.ok) {
    const message =
      "OpenRouter could not process this business document (" + response.status + ").";
    if (response.status >= 500)
      throw new ArtifactProviderOutcomeUnknown(
        message + " Provider outcome is unknown; reserved credits remain held.",
      );
    throw new Error(message);
  }
  let payload: {
    id?: string;
    model?: string;
    output_text?: string;
    output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
    usage?: { input_tokens?: number; output_tokens?: number; cost?: number };
  };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new ArtifactProviderOutcomeUnknown(
      "OpenRouter accepted document extraction but returned an unreadable response. Reserved credits remain held.",
    );
  }
  const extracted = textFromResponse(payload);
  if (!extracted)
    throw new ArtifactProviderOutcomeUnknown(
      "OpenRouter accepted document extraction but returned no usable text. Reserved credits remain held.",
    );
  const inputTokens = Number(payload.usage?.input_tokens ?? Math.ceil(bytes.length / 3));
  const outputTokens = Number(
    payload.usage?.output_tokens ?? Math.min(maxOutputTokens, Math.ceil(extracted.length / 4)),
  );
  const providerReportedCost = typeof payload.usage?.cost === "number" && payload.usage.cost >= 0;
  const cost = providerReportedCost
    ? Number(payload.usage?.cost)
    : (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000;
  return {
    text: extracted,
    requestId: payload.id ?? null,
    model: payload.model ?? "openrouter/auto",
    inputTokens,
    outputTokens,
    cost,
    costSource: providerReportedCost ? ("provider" as const) : ("estimated" as const),
  };
}

export async function processPendingBusinessArtifacts(admin: ReturnType<typeof getAdminClient>) {
  const { data: artifacts, error } = await admin
    .from("business_artifacts")
    .select("*")
    .eq("processing_status", "pending")
    .order("created_at", { ascending: true })
    .limit(2);
  if (error) throw new Error("Pending business artifacts could not be loaded.");
  let ready = 0,
    failed = 0,
    attention = 0;
  for (const artifact of artifacts ?? []) {
    const taskId = crypto.randomUUID();
    const { data: claimed } = await admin
      .from("business_artifacts")
      .update({
        processing_status: "processing",
        processing_task_id: taskId,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", artifact.id)
      .eq("processing_status", "pending")
      .select("id")
      .maybeSingle();
    if (!claimed) continue;
    let reservationId: string | null = null;
    let providerUsed = false;
    let providerOutcomeUnknown = false;
    const usageDetails: Record<string, unknown>[] = [];
    let reservationSettled = false,
      providerCost: number | null = null,
      actualCredits = 0,
      providerModel: string | null = null;
    try {
      const supportedTypes = [
        "application/pdf",
        "text/plain",
        "text/markdown",
        "text/csv",
        "application/json",
        "image/png",
        "image/jpeg",
        "image/webp",
      ];
      if (!supportedTypes.includes(artifact.mime_type))
        throw new Error("This file type is not supported.");
      const { data: config, error: configError } = await admin
        .from("platform_config")
        .select(
          "ai_credit_value_usd,ai_retail_markup,ai_input_cost_per_million_usd,ai_output_cost_per_million_usd,ai_embedding_model,ai_embedding_cost_per_million_usd,ai_artifact_max_reservation_credits,ai_task_max_tokens,business_artifact_max_size_bytes,business_artifact_max_text_chars,business_artifact_embedding_max_chars",
        )
        .eq("id", true)
        .single();
      if (configError || !config) throw new Error("Artifact AI pricing is unavailable.");
      if (Number(artifact.byte_size) > Number(config.business_artifact_max_size_bytes))
        throw new Error("This document exceeds the administrator-configured file size limit.");
      const estimateInput = Math.max(500, Math.ceil(Number(artifact.byte_size) / 2));
      const estimateCost =
        (estimateInput * Number(config.ai_input_cost_per_million_usd) +
          Number(config.ai_task_max_tokens) * Number(config.ai_output_cost_per_million_usd) +
          1500 * Number(config.ai_embedding_cost_per_million_usd)) /
        1_000_000;
      const reservationCredits = Math.max(
        1,
        Math.min(
          Number(config.ai_artifact_max_reservation_credits),
          Math.ceil(
            (estimateCost * Number(config.ai_retail_markup)) / Number(config.ai_credit_value_usd),
          ),
        ),
      );
      const { data: reserved, error: reserveError } = await admin.rpc("kaliza_reserve_ai_credits", {
        p_user_id: artifact.uploaded_by,
        p_business_id: artifact.business_id,
        p_task_id: taskId,
        p_amount: reservationCredits,
      });
      if (reserveError || !reserved)
        throw new Error("Insufficient AI credits to process this business document.");
      reservationId = reserved;
      await admin
        .from("business_artifacts")
        .update({ reservation_id: reservationId })
        .eq("id", artifact.id);
      const { data: file, error: fileError } = await admin.storage
        .from(bucket)
        .download(artifact.storage_path);
      if (fileError || !file)
        throw new Error("The uploaded business document could not be downloaded.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let extracted: {
        text: string;
        requestId: string | null;
        model: string;
        inputTokens: number;
        outputTokens: number;
        cost: number;
        costSource: "provider" | "estimated";
      };
      try {
        extracted = await extractArtifact(
          artifact.file_name,
          artifact.mime_type,
          bytes,
          Number(config.business_artifact_max_text_chars),
          Number(config.ai_task_max_tokens),
          artifact.uploaded_by,
          Number(config.ai_input_cost_per_million_usd),
          Number(config.ai_output_cost_per_million_usd),
        );
        providerUsed = true;
      } catch (error) {
        if (error instanceof ArtifactProviderOutcomeUnknown) providerOutcomeUnknown = true;
        throw error;
      }
      providerModel = extracted.model;
      providerCost =
        extracted.cost ??
        (extracted.inputTokens * Number(config.ai_input_cost_per_million_usd) +
          extracted.outputTokens * Number(config.ai_output_cost_per_million_usd)) /
          1_000_000;
      let inputTokens = extracted.inputTokens;
      const outputTokens = extracted.outputTokens;
      usageDetails.push({
        component_type: "document_extraction",
        provider_model: extracted.model,
        provider_request_id: extracted.requestId,
        input_tokens: extracted.inputTokens,
        output_tokens: extracted.outputTokens,
        provider_cost_usd: extracted.cost ?? providerCost,
        cost_source: extracted.costSource,
      });
      let embeddingVector: string | null = null,
        embeddingModel: string | null = null;
      try {
        const embedding = await createOpenRouterEmbedding(
          (artifact.file_name + " " + extracted.text).slice(
            0,
            Number(config.business_artifact_embedding_max_chars),
          ),
          String(config.ai_embedding_model),
          Number(config.ai_embedding_cost_per_million_usd),
        );
        embeddingVector = vectorLiteral(embedding.vector);
        embeddingModel = embedding.model;
        providerCost += embedding.providerCost;
        inputTokens += embedding.inputTokens;
        if (embedding.costSource !== "provider") providerOutcomeUnknown = true;
        usageDetails.push({
          component_type: "document_embedding",
          provider_model: embedding.model,
          provider_request_id: embedding.requestId,
          input_tokens: embedding.inputTokens,
          output_tokens: 0,
          provider_cost_usd: embedding.providerCost,
          cost_source: embedding.costSource,
        });
      } catch (embeddingError) {
        providerOutcomeUnknown = true;
        console.warn(
          "Artifact semantic indexing deferred; reservation held for reconciliation",
          embeddingError,
        );
      }
      const retailValue = providerCost * Number(config.ai_retail_markup);
      const calculated =
        providerCost <= 0
          ? 0
          : Math.max(1, Math.ceil(retailValue / Number(config.ai_credit_value_usd)));
      actualCredits = Math.min(calculated, reservationCredits);
      let needsAttention = calculated > reservationCredits || providerOutcomeUnknown;
      if (!providerOutcomeUnknown) {
        const { error: settleError } = await admin.rpc("kaliza_settle_ai_credits_with_metadata", {
          p_reservation_id: reservationId,
          p_actual_credits: actualCredits,
          p_provider_model: extracted.model,
          p_provider_request_id: extracted.requestId,
          p_input_tokens: inputTokens,
          p_output_tokens: outputTokens,
          p_provider_cost_usd: providerCost,
          p_retail_value_usd: retailValue,
          p_task_type: "artifact_processing",
          p_metadata: { usage_components: usageDetails },
        });
        if (settleError) needsAttention = true;
        else reservationSettled = true;
      }
      const { data: latest } = await admin
        .from("business_knowledge")
        .select("id,version")
        .eq("business_id", artifact.business_id)
        .eq("category", "document")
        .eq("knowledge_key", "artifact:" + artifact.id)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle();
      const { data: knowledge, error: knowledgeError } = await admin
        .from("business_knowledge")
        .insert({
          business_id: artifact.business_id,
          created_by: artifact.uploaded_by,
          category: "document",
          knowledge_key: "artifact:" + artifact.id,
          value: {
            fileName: artifact.file_name,
            summary: extracted.text.slice(0, Number(config.business_artifact_max_text_chars)),
          },
          confidence: 0.9,
          fact_status: "needs_confirmation",
          source_type: "document",
          source_id: artifact.id,
          version: (latest?.version ?? 0) + 1,
          supersedes_id: latest?.id ?? null,
          ...(embeddingVector
            ? { embedding: embeddingVector, embedding_model: embeddingModel }
            : {}),
        })
        .select("id")
        .single();
      if (knowledgeError || !knowledge)
        throw new Error("Extracted business knowledge could not be stored.");
      const { error: updateError } = await admin
        .from("business_artifacts")
        .update({
          extracted_text: extracted.text.slice(0, Number(config.business_artifact_max_text_chars)),
          processing_status: needsAttention ? "needs_attention" : "ready",
          provider_model: extracted.model,
          provider_cost_usd: providerCost,
          credits_charged: reservationSettled ? actualCredits : 0,
          provider_usage_details: usageDetails,
          last_error: needsAttention
            ? "Provider outcome, credit settlement or reservation limit requires administrator review."
            : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", artifact.id);
      if (updateError) {
        needsAttention = true;
        await admin
          .from("business_artifacts")
          .update({
            processing_status: "needs_attention",
            last_error: "Knowledge was extracted but the artifact record could not be finalized.",
            provider_usage_details: usageDetails,
            updated_at: new Date().toISOString(),
          })
          .eq("id", artifact.id);
      }
      await notifyKalizaUser({
        admin,
        userId: artifact.uploaded_by,
        businessId: artifact.business_id,
        category: "business",
        title: needsAttention ? "Business document needs review" : "Business document processed",
        body: needsAttention
          ? "The document was read, but its AI credit settlement needs administrator review."
          : "Kaliza extracted useful business information and added it to this business's knowledge.",
        idempotencyKey: "artifact:" + artifact.id + ":processed",
      });
      if (needsAttention) attention++;
      else ready++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Artifact processing failed.";
      let releaseFailed = false;
      if (reservationId && !providerUsed && !providerOutcomeUnknown && !reservationSettled) {
        const { error: releaseError } = await admin.rpc("kaliza_release_ai_credits", {
          p_reservation_id: reservationId,
          p_reason: "Business document processing failed before provider usage.",
        });
        releaseFailed = !!releaseError;
      }
      const requiresReview =
        providerUsed || providerOutcomeUnknown || reservationSettled || releaseFailed;
      await admin
        .from("business_artifacts")
        .update({
          processing_status: requiresReview ? "needs_attention" : "failed",
          last_error: (releaseFailed ? "Reserved credits could not be released. " : message).slice(
            0,
            500,
          ),
          provider_model: providerModel,
          provider_cost_usd: providerCost,
          credits_charged: reservationSettled ? actualCredits : 0,
          provider_usage_details: usageDetails,
          updated_at: new Date().toISOString(),
        })
        .eq("id", artifact.id);
      await notifyKalizaUser({
        admin,
        userId: artifact.uploaded_by,
        businessId: artifact.business_id,
        category: "business",
        title: requiresReview
          ? "Business document needs administrator review"
          : "Business document could not be processed",
        body: requiresReview
          ? "AI processing may have incurred provider cost. Any uncertain credit reservation remains held, or confirmed usage remains charged, until the document record is reconciled. " +
            message
          : message,
        idempotencyKey: "artifact:" + artifact.id + ":failed",
      });
      if (requiresReview) attention++;
      else failed++;
    }
  }
  return { ready, failed, needsAttention: attention };
}
