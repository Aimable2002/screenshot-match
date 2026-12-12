import { Buffer } from "node:buffer";
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import { getProductionVideoTerms, getVideoUpgradeTarget } from "./package-production.server";
import { videoSpecificationAllowed } from "./package-terms";
import { notifyKalizaUser } from "./notifications.server";

const bucket = "business-creatives";

async function userFromToken(token: string) {
  const client = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  return data.user;
}
function calculateCredits(cost: number, markup: number, creditValue: number) {
  return cost <= 0 ? 0 : Math.max(1, Math.ceil((cost * markup) / creditValue));
}
type SerializableJson =
  string | number | boolean | null | SerializableJson[] | { [key: string]: SerializableJson };
type OpenRouterImageModel = {
  id: string;
  name?: string;
  supported_parameters: Record<string, SerializableJson>;
};
type OpenRouterVideoModel = {
  id: string;
  name: string;
  generate_audio: boolean;
  supported_durations: number[];
  supported_resolutions: string[];
  supported_aspect_ratios: string[];
};
let imageModelCache: { models: OpenRouterImageModel[]; expiresAt: number } | null = null;
export async function fetchOpenRouterImageModels() {
  if (imageModelCache && imageModelCache.expiresAt > Date.now()) return imageModelCache.models;
  const response = await fetch("https://openrouter.ai/api/v1/images/models", {
    headers: {
      Accept: "application/json",
      Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("OpenRouter image model catalogue is unavailable.");
  const payload = (await response.json()) as { data?: Array<Record<string, unknown>> };
  const models: OpenRouterImageModel[] = (payload.data ?? []).flatMap((model) => {
    const id = model["id"];
    if (typeof id !== "string" || !id) return [];
    const name = model["name"];
    const supported =
      model["supported_parameters"] &&
      typeof model["supported_parameters"] === "object" &&
      !Array.isArray(model["supported_parameters"])
        ? (model["supported_parameters"] as Record<string, SerializableJson>)
        : {};
    return [{ id, ...(typeof name === "string" ? { name } : {}), supported_parameters: supported }];
  });
  imageModelCache = { models, expiresAt: Date.now() + 5 * 60 * 1000 };
  return models;
}

export const listOpenRouterImageModels = createServerFn({ method: "POST" })
  .inputValidator((v) => z.object({ accessToken: z.string().min(20) }).parse(v))
  .handler(async ({ data }) => {
    const user = await userFromToken(data.accessToken);
    const admin = getAdminClient();
    const { data: role } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .maybeSingle();
    if (!role) throw new Error("Administrator access required.");
    return await fetchOpenRouterImageModels();
  });

export async function generateBusinessImage(input: {
  admin: ReturnType<typeof getAdminClient>;
  userId: string;
  businessId: string;
  agentTaskId: string;
  prompt: string;
  aspectRatio: string;
  quality: "auto" | "low" | "medium" | "high" | "xhigh" | "max";
  referenceImageDataUrl?: string;
  sourceCreativeId?: string;
}) {
  const {
    admin,
    userId,
    businessId,
    agentTaskId,
    prompt,
    aspectRatio,
    quality,
    referenceImageDataUrl,
    sourceCreativeId,
  } = input;
  const { data: existing } = await admin
    .from("image_generation_jobs")
    .select("id,status,public_url,actual_credits,error_message")
    .eq("idempotency_key", agentTaskId)
    .maybeSingle();
  if (existing) {
    if (existing.public_url)
      return {
        creativeUrl: existing.public_url,
        jobId: existing.id,
        status: existing.status,
        creditsCharged: existing.actual_credits ?? 0,
        replayed: true,
      };
    throw new Error(
      existing.error_message ??
        "This image generation request is already being processed or needs attention.",
    );
  }
  const { data: config, error: configError } = await admin
    .from("platform_config")
    .select(
      "ai_credit_value_usd,ai_retail_markup,image_generation_max_reservation_credits,image_default_model",
    )
    .eq("id", true)
    .single();
  if (configError || !config || !config.image_default_model)
    throw new Error(
      "Image generation model and credit policy must be configured by an administrator.",
    );
  const imageModels = await fetchOpenRouterImageModels();
  const selectedImageModel = imageModels.find(
    (model) => model["id"] === config.image_default_model,
  );
  if (!selectedImageModel)
    throw new Error(
      "The configured OpenRouter image model is no longer available. An administrator must select an active model.",
    );
  const supportedImageParameters = selectedImageModel.supported_parameters;
  if (referenceImageDataUrl && !supportedImageParameters["input_references"])
    throw new Error(
      "The administrator-selected image model does not support editing reference images. Select a model with input_references support.",
    );
  const qualitySpec = supportedImageParameters["quality"];
  const qualityValues =
    qualitySpec &&
    typeof qualitySpec === "object" &&
    Array.isArray((qualitySpec as Record<string, unknown>)["values"])
      ? ((qualitySpec as Record<string, unknown>)["values"] as unknown[])
      : [];
  const aspectSpec = supportedImageParameters["aspect_ratio"];
  const aspectValues =
    aspectSpec &&
    typeof aspectSpec === "object" &&
    Array.isArray((aspectSpec as Record<string, unknown>)["values"])
      ? ((aspectSpec as Record<string, unknown>)["values"] as unknown[])
      : [];
  if (!aspectSpec && aspectRatio !== "1:1")
    throw new Error(
      "The selected image model does not support the requested aspect ratio. Choose 1:1 or select a model with aspect-ratio support.",
    );
  if (aspectValues.length && !aspectValues.includes(aspectRatio))
    throw new Error("The selected image model does not support the requested aspect ratio.");
  const qualitySupported = !qualityValues.length || qualityValues.includes(quality);
  const qualityToSend = qualitySupported ? quality : undefined;
  const reservationCredits = Number(config.image_generation_max_reservation_credits);
  if (!Number.isInteger(reservationCredits) || reservationCredits < 1)
    throw new Error("Image generation credit reservation policy is invalid.");
  const jobId = crypto.randomUUID();
  const { data: reservationId, error: reserveError } = await admin.rpc(
    "kaliza_reserve_ai_credits",
    {
      p_user_id: userId,
      p_business_id: businessId,
      p_task_id: jobId,
      p_amount: reservationCredits,
    },
  );
  if (reserveError || !reservationId)
    throw new Error("There are not enough AI credits reserved for image generation.");
  const { error: insertError } = await admin.from("image_generation_jobs").insert({
    id: jobId,
    business_id: businessId,
    user_id: userId,
    agent_task_id: agentTaskId,
    reservation_id: reservationId,
    source_creative_id: sourceCreativeId ?? null,
    idempotency_key: agentTaskId,
    status: "submitting",
    prompt,
    aspect_ratio: aspectRatio,
    quality,
    provider_model: config.image_default_model,
  });
  if (insertError) {
    await admin.rpc("kaliza_release_ai_credits", {
      p_reservation_id: reservationId,
      p_reason: "Image job could not be initialized.",
    });
    throw new Error(insertError.message || "Image generation could not be initialized.");
  }

  let generated = false;
  let providerOutcomeUnknown = false;
  let providerRequestId: string | null = null;
  try {
    let response: Response;
    try {
      response = await fetch("https://openrouter.ai/api/v1/images", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
          "Content-Type": "application/json",
          ...(process.env["KALIZA_APP_URL"]
            ? { "HTTP-Referer": process.env["KALIZA_APP_URL"] }
            : {}),
          "X-Title": "Kaliza",
        },
        body: JSON.stringify({
          model: config.image_default_model,
          prompt,
          ...(supportedImageParameters["quality"] && qualityToSend
            ? { quality: qualityToSend }
            : {}),
          ...(supportedImageParameters["aspect_ratio"] ? { aspect_ratio: aspectRatio } : {}),
          ...(referenceImageDataUrl ? { input_references: [referenceImageDataUrl] } : {}),
        }),
        signal: AbortSignal.timeout(120000),
      });
    } catch {
      providerOutcomeUnknown = true;
      throw new Error(
        "OpenRouter did not confirm whether the image generation request was accepted. Credits remain reserved for reconciliation.",
      );
    }
    if (!response.ok) {
      providerOutcomeUnknown = response.status >= 500;
      throw new Error("OpenRouter image generation failed (" + response.status + ").");
    }
    providerOutcomeUnknown = true;
    let payload: {
      model?: string;
      usage?: {
        cost?: number;
        input_tokens?: number;
        output_tokens?: number;
        prompt_tokens?: number;
        completion_tokens?: number;
      };
      data?: Array<{ b64_json?: string; media_type?: string; url?: string }>;
    };
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      throw new Error(
        "OpenRouter accepted the image request but returned an unreadable result. Credits remain reserved.",
      );
    }
    providerRequestId =
      response.headers.get("x-request-id") ?? response.headers.get("x-openrouter-request-id");
    const imageItem = payload.data?.[0];
    const base64 = imageItem?.b64_json;
    if (!base64)
      throw new Error(
        "OpenRouter may have accepted the image request but did not return inline image data. Credits remain reserved.",
      );
    const contentType = imageItem?.media_type ?? "image/png";
    if (!["image/png", "image/jpeg", "image/webp"].includes(contentType))
      throw new Error("OpenRouter returned an unsupported image media type.");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const extension = contentType === "image/jpeg" ? "jpg" : (contentType.split("/")[1] ?? "png");
    generated = true;
    providerOutcomeUnknown = false;
    const parsed = { bytes, contentType, extension };
    const storagePath = businessId + "/" + jobId + "." + parsed.extension;
    const { error: uploadError } = await admin.storage
      .from(bucket)
      .upload(storagePath, parsed.bytes, { contentType: parsed.contentType, upsert: false });
    if (uploadError)
      throw new Error("The generated image could not be saved to the business creative library.");
    const { data: publicData } = admin.storage.from(bucket).getPublicUrl(storagePath);
    const publicUrl = publicData.publicUrl;
    const providerCost = typeof payload.usage?.cost === "number" ? payload.usage.cost : null;
    const markup = Number(config.ai_retail_markup),
      creditValue = Number(config.ai_credit_value_usd);
    let actualCredits = 0,
      needsAttention = false,
      reservationSettled = false;
    if (providerCost === null) {
      needsAttention = true;
    } else {
      const calculated = calculateCredits(providerCost, markup, creditValue);
      actualCredits = calculated;
      const { error: settleError } = await admin.rpc("kaliza_settle_ai_credits", {
        p_reservation_id: reservationId,
        p_actual_credits: actualCredits,
        p_provider_model: payload.model ?? config.image_default_model,
        p_provider_request_id: providerRequestId,
        p_input_tokens: Number(payload.usage?.input_tokens ?? payload.usage?.prompt_tokens ?? 0),
        p_output_tokens: Number(
          payload.usage?.output_tokens ?? payload.usage?.completion_tokens ?? 0,
        ),
        p_provider_cost_usd: providerCost,
        p_retail_value_usd: providerCost * markup,
        p_task_type: "image_generation",
      });
      if (settleError) needsAttention = true;
      else reservationSettled = true;
    }
    const { error: creativeError } = await admin.from("business_creatives").insert({
      business_id: businessId,
      created_by: userId,
      agent_task_id: agentTaskId,
      image_job_id: jobId,
      media_type: "image",
      status: needsAttention ? "needs_attention" : "ready",
      prompt,
      provider_model: payload.model ?? config.image_default_model,
      provider_request_id: providerRequestId,
      storage_path: storagePath,
      public_url: publicUrl,
      content_type: parsed.contentType,
      file_size_bytes: parsed.bytes.byteLength,
    });
    if (creativeError) needsAttention = true;
    const { error: jobUpdateError } = await admin
      .from("image_generation_jobs")
      .update({
        status: needsAttention ? "needs_attention" : "completed",
        provider_request_id: providerRequestId,
        provider_model: payload.model ?? config.image_default_model,
        provider_cost_usd: providerCost,
        actual_credits: reservationSettled ? actualCredits : 0,
        storage_path: storagePath,
        public_url: publicUrl,
        error_message: needsAttention
          ? "Provider cost, credit settlement or creative indexing requires administrator review."
          : null,
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    if (jobUpdateError)
      throw new Error("The image was generated, but its job record could not be finalized.");
    await notifyKalizaUser({
      admin,
      userId,
      businessId,
      category: "creative",
      title: "Ad image generated",
      body: "Kaliza generated a new image and added it to this business's creative library.",
      idempotencyKey: "image:" + jobId + ":ready",
    });
    return {
      creativeUrl: publicUrl,
      jobId,
      status: needsAttention ? "needs_attention" : "completed",
      creditsCharged: reservationSettled ? actualCredits : 0,
      needsAttention,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Image generation failed.";
    let reservationReleaseFailed = false;
    if (!generated && !providerOutcomeUnknown) {
      const { error: releaseError } = await admin.rpc("kaliza_release_ai_credits", {
        p_reservation_id: reservationId,
        p_reason: "Image generation was rejected before an asset was returned.",
      });
      reservationReleaseFailed = !!releaseError;
    }
    await admin
      .from("image_generation_jobs")
      .update({
        status:
          generated || providerOutcomeUnknown || reservationReleaseFailed
            ? "needs_attention"
            : "failed",
        provider_request_id: providerRequestId,
        error_message: reservationReleaseFailed
          ? "Image generation failed and reserved credits could not be released."
          : message,
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    throw error;
  }
}

let videoModelCache: { models: OpenRouterVideoModel[]; expiresAt: number } | null = null;
async function fetchVideoModels() {
  if (videoModelCache && videoModelCache.expiresAt > Date.now()) return videoModelCache.models;
  const response = await fetch("https://openrouter.ai/api/v1/videos/models", {
    headers: {
      Accept: "application/json",
      Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("OpenRouter video model catalogue is unavailable.");
  const payload = (await response.json()) as { data?: Array<Record<string, unknown>> };
  const models: OpenRouterVideoModel[] = (payload.data ?? []).flatMap((model) => {
    const id = model["id"];
    if (typeof id !== "string" || !id) return [];
    const name = model["name"];
    const generateAudio =
      typeof model["generate_audio"] === "boolean" ? model["generate_audio"] : undefined;
    const durations = Array.isArray(model["supported_durations"])
      ? model["supported_durations"].filter((value): value is number => typeof value === "number")
      : undefined;
    const resolutions = Array.isArray(model["supported_resolutions"])
      ? model["supported_resolutions"].filter((value): value is string => typeof value === "string")
      : undefined;
    const ratios = Array.isArray(model["supported_aspect_ratios"])
      ? model["supported_aspect_ratios"].filter(
          (value): value is string => typeof value === "string",
        )
      : undefined;
    return [
      {
        id,
        name: typeof name === "string" ? name : id,
        generate_audio: generateAudio ?? false,
        supported_durations: durations ?? [],
        supported_resolutions: resolutions ?? [],
        supported_aspect_ratios: ratios ?? [],
      },
    ];
  });
  videoModelCache = { models, expiresAt: Date.now() + 5 * 60 * 1000 };
  return models;
}

export const listOpenRouterVideoModels = createServerFn({ method: "POST" })
  .inputValidator((v) => z.object({ accessToken: z.string().min(20) }).parse(v))
  .handler(async ({ data }) => {
    const user = await userFromToken(data.accessToken);
    const admin = getAdminClient();
    const { data: role } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .maybeSingle();
    if (!role) throw new Error("Administrator access required.");
    return await fetchVideoModels();
  });

export async function queueBusinessVideo(input: {
  admin: ReturnType<typeof getAdminClient>;
  userId: string;
  businessId: string;
  agentTaskId: string;
  prompt: string;
  durationSeconds?: number;
  aspectRatio?: string;
}) {
  const { admin, userId, businessId, agentTaskId, prompt } = input;
  const { data: existing } = await admin
    .from("video_generation_jobs")
    .select("id,status,provider_job_id,public_url,error_message")
    .eq("idempotency_key", agentTaskId)
    .maybeSingle();
  if (existing) {
    if (existing.public_url || existing.provider_job_id)
      return {
        jobId: existing.id,
        providerJobId: existing.provider_job_id,
        status: existing.status,
        videoUrl: existing.public_url,
        replayed: true,
      };
    throw new Error(
      existing.error_message ?? "This video request is already being processed or needs attention.",
    );
  }
  const { data: config, error: configError } = await admin
    .from("platform_config")
    .select(
      "video_default_model,video_default_duration_seconds,video_default_resolution,video_default_aspect_ratio,video_generate_audio,video_generation_max_reservation_credits",
    )
    .eq("id", true)
    .single();
  if (configError || !config || !config.video_default_model)
    throw new Error(
      "An administrator must select an OpenRouter video model from the live model catalogue before video generation can be used.",
    );
  const terms = await getProductionVideoTerms(admin, userId);
  if (terms["video_commitment_max"] != null && Number(terms["video_commitment_max"]) === 0) {
    const target = await getVideoUpgradeTarget(admin);
    throw new Error(
      "KALIZA_UPGRADE_REQUIRED:video_generation" +
        (target ? ":" + target.id + ":" + target.name : ""),
    );
  }
  const entitlements = (terms["entitlements"] ?? {}) as Record<string, unknown>;
  const duration = input.durationSeconds ?? Number(entitlements["video_duration_seconds"] ?? config.video_default_duration_seconds);
  const resolution = String(entitlements["video_resolution"] ?? config.video_default_resolution);
  const generateAudio = typeof entitlements["video_sound"] === "boolean" ? entitlements["video_sound"] : config.video_generate_audio;
  if (!videoSpecificationAllowed(entitlements, duration, resolution, generateAudio)) {
    throw new Error("KALIZA_UPGRADE_REQUIRED:video_specification");
  }
  const aspectRatio = input.aspectRatio ?? String(config.video_default_aspect_ratio);
  const models = await fetchVideoModels();
  const model = models.find((item) => item["id"] === config.video_default_model);
  if (!model)
    throw new Error(
      "The configured OpenRouter video model is no longer available. An administrator must select an active model.",
    );
  const durations = model.supported_durations ?? [];
  const resolutions = model.supported_resolutions ?? [];
  const ratios = model.supported_aspect_ratios ?? [];
  if (generateAudio && model.generate_audio !== true)
    throw new Error("The selected OpenRouter video model does not support generated audio.");
  if (durations.length && !durations.includes(duration))
    throw new Error("The selected video model does not support the configured duration.");
  if (resolutions.length && !resolutions.includes(resolution))
    throw new Error("The selected video model does not support the configured resolution.");
  if (ratios.length && !ratios.includes(aspectRatio))
    throw new Error("The selected video model does not support the requested aspect ratio.");
  const jobId = crypto.randomUUID();
  const { data: reservationId, error: reserveError } = await admin.rpc(
    "kaliza_reserve_ai_credits",
    {
      p_user_id: userId,
      p_business_id: businessId,
      p_task_id: jobId,
      p_amount: config.video_generation_max_reservation_credits,
    },
  );
  if (reserveError || !reservationId)
    throw new Error("There are not enough AI credits reserved for video generation.");
  const { error: insertError } = await admin.from("video_generation_jobs").insert({
    id: jobId,
    business_id: businessId,
    user_id: userId,
    agent_task_id: agentTaskId,
    reservation_id: reservationId,
    idempotency_key: agentTaskId,
    status: "submitting",
    provider_model: config.video_default_model,
    prompt,
    duration_seconds: duration,
    resolution,
    aspect_ratio: aspectRatio,
    generate_audio: generateAudio,
  });
  if (insertError) {
    await admin.rpc("kaliza_release_ai_credits", {
      p_reservation_id: reservationId,
      p_reason: "Video job could not be initialized.",
    });
    throw new Error(insertError.message || "Video generation could not be initialized.");
  }
  let providerOutcomeUnknown = false;
  let providerJobId: string | null = null;
  let pollingUrl: string | null = null;
  try {
    let response: Response;
    try {
      response = await fetch("https://openrouter.ai/api/v1/videos", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: config.video_default_model,
          prompt,
          duration,
          resolution,
          aspect_ratio: aspectRatio,
          generate_audio: generateAudio,
          user: userId,
          session_id: agentTaskId,
        }),
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      providerOutcomeUnknown = true;
      throw new Error(
        "OpenRouter did not confirm whether the video job was accepted. Credits remain reserved for reconciliation.",
      );
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      providerOutcomeUnknown = response.status >= 500;
      throw new Error(
        "OpenRouter video submission failed (" + response.status + "): " + detail.slice(0, 300),
      );
    }
    providerOutcomeUnknown = true;
    let result: { id?: string; polling_url?: string; status?: string };
    try {
      result = (await response.json()) as { id?: string; polling_url?: string; status?: string };
    } catch {
      throw new Error(
        "OpenRouter accepted the video request but returned an unreadable job reference. Credits remain reserved.",
      );
    }
    providerJobId = typeof result.id === "string" ? result.id : null;
    pollingUrl = typeof result.polling_url === "string" ? result.polling_url : null;
    if (!providerJobId || !pollingUrl)
      throw new Error(
        "OpenRouter may have accepted the video job but did not return a complete job reference.",
      );
    const parsedPollingUrl = new URL(pollingUrl, "https://openrouter.ai");
    if (
      parsedPollingUrl.origin !== "https://openrouter.ai" ||
      !parsedPollingUrl.pathname.startsWith("/api/v1/videos/")
    )
      throw new Error("OpenRouter returned an untrusted video polling URL.");
    pollingUrl = parsedPollingUrl.toString();
    const { error: updateError } = await admin
      .from("video_generation_jobs")
      .update({
        provider_job_id: providerJobId,
        polling_url: pollingUrl,
        status: result.status === "completed" ? "processing" : "pending",
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    if (updateError)
      throw new Error(
        "OpenRouter accepted the video job but Kaliza could not save its polling reference. Administrator reconciliation is required.",
      );
    providerOutcomeUnknown = false;
    return {
      jobId,
      providerJobId,
      status: result.status ?? "pending",
      model: config.video_default_model,
      durationSeconds: duration,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Video submission failed.";
    if (providerOutcomeUnknown) {
      const { error: updateError } = await admin
        .from("video_generation_jobs")
        .update({
          status: "needs_attention",
          provider_job_id: providerJobId,
          polling_url: pollingUrl,
          error_message: message,
          updated_at: new Date().toISOString(),
        })
        .eq("id", jobId);
      if (updateError)
        console.error("Unknown OpenRouter video job could not be persisted", jobId, updateError);
    } else {
      const { error: releaseError } = await admin.rpc("kaliza_release_ai_credits", {
        p_reservation_id: reservationId,
        p_reason: "Video submission was rejected before a provider job was accepted.",
      });
      await admin
        .from("video_generation_jobs")
        .update({
          status: releaseError ? "needs_attention" : "failed",
          error_message: releaseError
            ? "Video request failed and reserved credits need administrator reconciliation."
            : message,
          updated_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        })
        .eq("id", jobId);
    }
    throw error;
  }
}

export async function processPendingVideoJobs(admin: ReturnType<typeof getAdminClient>) {
  const { data: jobs, error } = await admin.rpc("kaliza_claim_video_generation_jobs", {
    p_limit: 2,
    p_lease_seconds: 900,
  });
  if (error) throw new Error("Video job queue could not be loaded.");
  let completed = 0,
    failed = 0,
    attention = 0;
  for (const job of jobs ?? []) {
    try {
      const pollUrl = String(job.polling_url ?? "");
      if (!pollUrl.startsWith("https://openrouter.ai/api/v1/videos/"))
        throw new Error("Untrusted video polling URL.");
      let poll: Response;
      try {
        poll = await fetch(pollUrl, {
          headers: { Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY") },
          signal: AbortSignal.timeout(30000),
        });
      } catch {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      if (!poll.ok) {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      let status: {
        status?: string;
        error?: string;
        unsigned_urls?: string[];
        usage?: { cost?: number };
        generation_id?: string;
      };
      try {
        status = (await poll.json()) as typeof status;
      } catch {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      const current = String(status.status ?? "");
      if (["failed", "cancelled", "expired"].includes(current)) {
        const { error: releaseError } = await admin.rpc("kaliza_release_ai_credits", {
          p_reservation_id: job.reservation_id,
          p_reason: "OpenRouter video generation " + current + ".",
        });
        if (releaseError) {
          await admin
            .from("video_generation_jobs")
            .update({
              status: "needs_attention",
              error_message:
                "Provider generation failed, but the reserved AI credits could not be released.",
              claim_token: null,
              claimed_at: null,
              lease_expires_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", job.id)
            .eq("claim_token", job.claim_token);
          attention++;
          continue;
        }
        await admin
          .from("video_generation_jobs")
          .update({
            status: "failed",
            error_message: status.error ?? current,
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
            completed_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        await notifyKalizaUser({
          admin,
          userId: job.user_id,
          businessId: job.business_id,
          category: "creative",
          title: "Video generation failed",
          body: "OpenRouter could not complete your video. The reserved AI credits were returned.",
          idempotencyKey: "video:" + job.id + ":failed",
        });
        failed++;
        continue;
      }
      if (current !== "completed") {
        await admin
          .from("video_generation_jobs")
          .update({
            status: "processing",
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      const providerJobId = String(job.provider_job_id ?? "");
      if (!providerJobId) throw new Error("The OpenRouter video job reference is missing.");
      // Download through OpenRouter's authenticated content proxy; unsigned_urls can be
      // upstream storage URLs and must not be trusted as arbitrary server-side fetch targets.
      const contentUrl = `https://openrouter.ai/api/v1/videos/${encodeURIComponent(providerJobId)}/content?index=0`;
      let videoResponse: Response;
      try {
        videoResponse = await fetch(contentUrl, {
          headers: { Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY") },
          signal: AbortSignal.timeout(120000),
        });
      } catch {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      if (!videoResponse.ok) {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await videoResponse.arrayBuffer());
      } catch {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      const storagePath = job.business_id + "/" + job.id + ".mp4";
      const { error: uploadError } = await admin.storage
        .from(bucket)
        .upload(storagePath, bytes, { contentType: "video/mp4", upsert: true });
      if (uploadError) {
        await admin
          .from("video_generation_jobs")
          .update({
            claim_token: null,
            claimed_at: null,
            lease_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("claim_token", job.claim_token);
        continue;
      }
      const { data: publicData } = admin.storage.from(bucket).getPublicUrl(storagePath);
      const publicUrl = publicData.publicUrl;
      const cost = typeof status.usage?.cost === "number" ? status.usage.cost : null;
      let actualCredits = 0,
        needsAttention = false,
        reservationSettled = false;
      if (cost === null) {
        needsAttention = true;
      } else {
        const { data: config } = await admin
          .from("platform_config")
          .select("ai_credit_value_usd,ai_retail_markup")
          .eq("id", true)
          .single();
        if (!config) throw new Error("AI credit policy unavailable during video settlement.");
        const { data: reservation, error: reservationError } = await admin
          .from("ai_credit_reservations")
          .select("reserved_credits,status")
          .eq("id", job.reservation_id)
          .single();
        if (reservationError || !reservation || reservation.status !== "reserved")
          throw new Error("The video credit reservation could not be verified.");
        const reservationCredits = Number(reservation.reserved_credits);
        const calculated = calculateCredits(
          cost,
          Number(config.ai_retail_markup),
          Number(config.ai_credit_value_usd),
        );
        actualCredits = calculated;
        const { error: settleError } = await admin.rpc("kaliza_settle_ai_credits", {
          p_reservation_id: job.reservation_id,
          p_actual_credits: actualCredits,
          p_provider_model: job.provider_model,
          p_provider_request_id: status.generation_id ?? job.provider_job_id,
          p_input_tokens: 0,
          p_output_tokens: 0,
          p_provider_cost_usd: cost,
          p_retail_value_usd: cost * Number(config.ai_retail_markup),
          p_task_type: "video_generation",
        });
        if (settleError) needsAttention = true;
        else reservationSettled = true;
      }
      const { error: creativeError } = await admin.from("business_creatives").insert({
        business_id: job.business_id,
        created_by: job.user_id,
        agent_task_id: job.agent_task_id,
        video_job_id: job.id,
        media_type: "video",
        status: needsAttention ? "needs_attention" : "ready",
        prompt: job.prompt,
        provider_model: job.provider_model,
        provider_request_id: status.generation_id ?? job.provider_job_id,
        storage_path: storagePath,
        public_url: publicUrl,
        content_type: "video/mp4",
        file_size_bytes: bytes.byteLength,
      });
      if (creativeError) needsAttention = true;
      const { error: jobUpdateError } = await admin
        .from("video_generation_jobs")
        .update({
          status: needsAttention ? "needs_attention" : "completed",
          provider_cost_usd: cost,
          actual_credits: reservationSettled ? actualCredits : 0,
          storage_path: storagePath,
          public_url: publicUrl,
          error_message: needsAttention
            ? "Provider cost, credit settlement or creative indexing requires administrator review."
            : null,
          claim_token: null,
          claimed_at: null,
          lease_expires_at: null,
          updated_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("claim_token", job.claim_token);
      if (jobUpdateError)
        throw new Error("The video was generated, but its job record could not be finalized.");
      await notifyKalizaUser({
        admin,
        userId: job.user_id,
        businessId: job.business_id,
        category: "creative",
        title: "Video is ready",
        body: "Your generated video is available in the business creative library.",
        idempotencyKey: "video:" + job.id + ":ready",
      });
      if (needsAttention) attention++;
      else completed++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Video processing failed.";
      await admin
        .from("video_generation_jobs")
        .update({
          status: "needs_attention",
          error_message: message,
          claim_token: null,
          claimed_at: null,
          lease_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("claim_token", job.claim_token);
      attention++;
    }
  }
  return { completed, failed, needsAttention: attention };
}

const editBusinessImageSchema = z.object({
  accessToken: z.string().min(20),
  businessId: z.string().uuid(),
  sourceCreativeId: z.string().uuid(),
  requestId: z.string().uuid(),
  prompt: z.string().trim().min(3).max(2000),
});

export const editBusinessImage = createServerFn({ method: "POST" })
  .inputValidator((v) => editBusinessImageSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await userFromToken(data.accessToken);
    const admin = getAdminClient();
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    const { data: source, error: sourceError } = await admin
      .from("business_creatives")
      .select("id,business_id,status,storage_path,content_type,file_size_bytes,image_job_id")
      .eq("id", data.sourceCreativeId)
      .eq("business_id", data.businessId)
      .eq("media_type", "image")
      .maybeSingle();
    if (sourceError || !source || source.status !== "ready" || !source.storage_path)
      throw new Error("The source image is unavailable for editing.");
    if (Number(source.file_size_bytes ?? 0) > 10 * 1024 * 1024)
      throw new Error("The source image must be smaller than 10 MB to edit.");
    if (
      !source.storage_path.startsWith(data.businessId + "/") ||
      !["image/png", "image/jpeg", "image/webp"].includes(source.content_type)
    )
      throw new Error("The source image is not a supported business creative.");
    const { data: file, error: downloadError } = await admin.storage
      .from(bucket)
      .download(source.storage_path);
    if (downloadError || !file)
      throw new Error(
        "The source image could not be loaded from this business's creative library.",
      );
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024)
      throw new Error("The source image must be smaller than 10 MB to edit.");
    const contentType = source.content_type;
    const referenceImageDataUrl = `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
    let aspectRatio = "1:1";
    if (source.image_job_id) {
      const { data: sourceJob } = await admin
        .from("image_generation_jobs")
        .select("aspect_ratio")
        .eq("id", source.image_job_id)
        .maybeSingle();
      if (sourceJob?.aspect_ratio) aspectRatio = sourceJob.aspect_ratio;
    }
    const { data: rateConfig, error: rateConfigError } = await admin
      .from("platform_config")
      .select("agent_max_requests_per_business_per_hour,agent_max_concurrent_tasks_per_business")
      .eq("id", true)
      .single();
    if (rateConfigError || !rateConfig) throw new Error("The business rate-limit policy is unavailable.");
    const { data: rateLimitData, error: rateLimitError } = await admin.rpc("kaliza_consume_business_rate_limit", {
      p_business_id: data.businessId,
      p_request_id: data.requestId,
      p_bucket_key: "creative_edit",
      p_hourly_limit: Number(rateConfig.agent_max_requests_per_business_per_hour),
      p_concurrent_limit: Number(rateConfig.agent_max_concurrent_tasks_per_business),
    });
    if (rateLimitError || !rateLimitData) throw new Error("Kaliza could not verify the creative editing rate limit.");
    const rateLimit = rateLimitData as { allowed?: boolean; reason?: string; retry_after_seconds?: number };
    if (!rateLimit.allowed) {
      const retryMinutes = Math.max(1, Math.ceil(Number(rateLimit.retry_after_seconds ?? 60) / 60));
      throw new Error(rateLimit.reason === "concurrency"
        ? "This business already has the maximum number of active AI tasks. Try again in about a minute."
        : `This business has reached its hourly creative editing limit. Try again in about ${retryMinutes} minute(s).`);
    }
    try {
      return await generateBusinessImage({
        admin,
        userId: user.id,
        businessId: data.businessId,
        agentTaskId: data.requestId,
        prompt: data.prompt,
        aspectRatio,
        quality: "auto",
        referenceImageDataUrl,
        sourceCreativeId: source.id,
      });
    } finally {
      await admin.from("business_rate_limit_events").update({completed_at:new Date().toISOString()})
        .eq("request_id",data.requestId).eq("bucket_key","creative_edit").is("completed_at",null);
    }
  });
