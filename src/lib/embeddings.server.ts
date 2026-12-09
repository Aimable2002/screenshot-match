import { requiredEnv } from "./provider-http.server";

export type EmbeddingResult = {
  vector: number[];
  model: string;
  requestId: string | null;
  inputTokens: number;
  providerCost: number;
  costSource: "provider" | "unavailable";
};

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
