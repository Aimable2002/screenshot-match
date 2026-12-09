import { requiredEnv } from "./provider-http.server";
import { getAdminClient } from "./supabase-admin.server";

export type EmbeddingResult = {
  vector: number[];
  model: string;
  requestId: string | null;
  inputTokens: number;
  providerCost: number;
  costSource: "provider" | "unavailable";
};


const EMBEDDING_PROFILE_PROVIDER = "openrouter";
const EMBEDDING_PROFILE_CAPABILITY = "embeddings";
const EMBEDDING_DIMENSIONS = 1536;
const EMBEDDING_CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

type EmbeddingCatalogModel = {
  id?: unknown;
  description?: unknown;
  dimensions?: unknown;
  output_dimensions?: unknown;
  architecture?: {
    input_modalities?: unknown;
    output_modalities?: unknown;
  };
};

function catalogModelDimensions(model: EmbeddingCatalogModel) {
  if (typeof model.dimensions === "number") return model.dimensions;
  if (typeof model.output_dimensions === "number") return model.output_dimensions;
  const description = typeof model.description === "string" ? model.description : "";
  const match = description.match(/\\b(\\d{3,5})[- ]dimensional\\b/i);
  return match ? Number(match[1]) : null;
}

/**
 * Resolves a provider-owned embedding model profile.
 * The active model is pinned so every stored vector remains in the same vector space.
 * OpenRouter's catalogue is refreshed periodically; a model change is only permitted
 * while no business knowledge vectors exist, and candidates must declare 1536 dimensions.
 */
export async function getOpenRouterEmbeddingModel(
  admin: ReturnType<typeof getAdminClient>,
) {
  const { data: profile, error: profileError } = await admin
    .from("platform_provider_profiles")
    .select("active_model,dimensions,catalog_checked_at")
    .eq("provider", EMBEDDING_PROFILE_PROVIDER)
    .eq("capability", EMBEDDING_PROFILE_CAPABILITY)
    .maybeSingle();
  if (profileError) throw new Error("The OpenRouter embedding profile could not be loaded.");

  const lastChecked = profile?.catalog_checked_at
    ? new Date(profile.catalog_checked_at).getTime()
    : 0;
  const catalogIsFresh =
    Number.isFinite(lastChecked) && Date.now() - lastChecked < EMBEDDING_CATALOG_TTL_MS;
  if (profile?.active_model && catalogIsFresh) return String(profile.active_model);

  let catalog: EmbeddingCatalogModel[] = [];
  try {
    const response = await fetch("https://openrouter.ai/api/v1/embeddings/models", {
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error("OpenRouter embedding catalogue request failed.");
    const payload = (await response.json()) as { data?: EmbeddingCatalogModel[] };
    catalog = Array.isArray(payload.data) ? payload.data : [];
  } catch (error) {
    // Keep using the last verified profile during temporary catalogue outages.
    if (profile?.active_model && Number(profile.dimensions) === EMBEDDING_DIMENSIONS)
      return String(profile.active_model);
    throw error instanceof Error
      ? error
      : new Error("OpenRouter embedding catalogue is unavailable.");
  }

  const eligible = catalog.filter((model) => {
    const id = typeof model.id === "string" ? model.id : "";
    const inputs = Array.isArray(model.architecture?.input_modalities)
      ? model.architecture.input_modalities
      : [];
    const outputs = Array.isArray(model.architecture?.output_modalities)
      ? model.architecture.output_modalities
      : [];
    return (
      !!id &&
      inputs.includes("text") &&
      outputs.includes("embeddings") &&
      catalogModelDimensions(model) === EMBEDDING_DIMENSIONS
    );
  });

  const current = catalog.find((model) => {
    if (model.id !== profile?.active_model) return false;
    const inputs = Array.isArray(model.architecture?.input_modalities)
      ? model.architecture.input_modalities
      : [];
    const outputs = Array.isArray(model.architecture?.output_modalities)
      ? model.architecture.output_modalities
      : [];
    return inputs.includes("text") && outputs.includes("embeddings");
  });
  if (current && Number(profile?.dimensions) === EMBEDDING_DIMENSIONS) {
    const { error } = await admin
      .from("platform_provider_profiles")
      .update({ catalog_checked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("provider", EMBEDDING_PROFILE_PROVIDER)
      .eq("capability", EMBEDDING_PROFILE_CAPABILITY);
    if (error) throw new Error("The OpenRouter embedding profile could not be refreshed.");
    return String(current.id);
  }

  if (profile?.active_model) {
    const { count, error } = await admin
      .from("business_knowledge")
      .select("id", { count: "exact", head: true })
      .not("embedding", "is", null);
    if (error) throw new Error("Existing business memory vectors could not be checked.");
    if ((count ?? 0) > 0)
      throw new Error(
        "The active embedding model is no longer available. Existing business memory is protected until a compatible re-index migration is prepared.",
      );
  }

  const selected = eligible[0];
  if (!selected || typeof selected.id !== "string")
    throw new Error(
      "OpenRouter has no catalogue-listed text embedding model with the 1536 dimensions required by Kaliza's current vector schema.",
    );

  const { error: saveError } = await admin.from("platform_provider_profiles").upsert(
    {
      provider: EMBEDDING_PROFILE_PROVIDER,
      capability: EMBEDDING_PROFILE_CAPABILITY,
      active_model: selected.id,
      dimensions: EMBEDDING_DIMENSIONS,
      catalog_checked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "provider,capability" },
  );
  if (saveError) throw new Error("The discovered OpenRouter embedding model could not be saved.");
  return selected.id;
}

export async function createOpenRouterEmbedding(
  input: string,
  model: string,
) {
  const response = await fetch("https://openrouter.ai/api/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + requiredEnv("OPENROUTER_API_KEY"),
      "Content-Type": "application/json",
      ...(process.env["KALIZA_APP_URL"] ? { "HTTP-Referer": process.env["KALIZA_APP_URL"] } : {}),
      "X-Title": "Kaliza",
    },
    body: JSON.stringify({ model, input, encoding_format: "float" }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw new Error("OpenRouter embedding request failed (" + response.status + ").");
  const payload = (await response.json()) as {
    id?: string;
    model?: string;
    data?: Array<{ embedding?: number[] }>;
    usage?: { prompt_tokens?: number; total_tokens?: number; cost?: number };
  };
  const vector = payload.data?.[0]?.embedding;
  if (
    !Array.isArray(vector) ||
    vector.length !== 1536 ||
    vector.some((value) => !Number.isFinite(value))
  )
    throw new Error(
      "The configured embedding model must return exactly 1536 finite dimensions for Kaliza business memory.",
    );
  const inputTokens = Number(
    payload.usage?.prompt_tokens ?? payload.usage?.total_tokens ?? Math.ceil(input.length / 4),
  );
  const hasProviderCost =
    typeof payload.usage?.cost === "number" &&
    Number.isFinite(payload.usage.cost) &&
    payload.usage.cost >= 0;
  const costSource = hasProviderCost ? "provider" : "unavailable";
  const providerCost = hasProviderCost ? Number(payload.usage?.cost) : 0;
  return {
    vector,
    model: payload.model ?? model,
    requestId: payload.id ?? null,
    inputTokens,
    providerCost,
    costSource,
  } satisfies EmbeddingResult;
}

export function vectorLiteral(vector: number[]) {
  if (vector.length !== 1536 || vector.some((value) => !Number.isFinite(value)))
    throw new Error("Invalid embedding vector: Kaliza requires 1536 finite dimensions.");
  return "[" + vector.map((value) => Number(value).toString()).join(",") + "]";
}
