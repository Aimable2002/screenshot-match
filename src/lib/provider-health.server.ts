import { ZernioV2Error } from "@zernio/node";
import { checkFlutterwaveAuthentication } from "./flutterwave.server";
import { getZernioClient } from "./zernio.server";

type ProviderHealth = {
  provider: "zernio" | "openrouter" | "flutterwave";
  status: "healthy" | "degraded" | "not_configured";
  checkedAt: string;
  lastErrorCode: string | null;
  metadata: Record<string, unknown>;
};

async function readJson(url: string, apiKey: string) {
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { /* HTTP status is sufficient */ }
  return { response, body };
}

function missingKey(provider: ProviderHealth["provider"], checkedAt: string): ProviderHealth {
  return { provider, status: "not_configured", checkedAt, lastErrorCode: "api_key_missing", metadata: {} };
}

function failed(provider: ProviderHealth["provider"], checkedAt: string, code: string, message: string): ProviderHealth {
  return { provider, status: "degraded", checkedAt, lastErrorCode: code, metadata: { message: message.slice(0, 400) } };
}

/** Read-only API authentication check; it does not create posts, messages, calls or ads. */
export async function checkZernioHealth(checkedAt = new Date().toISOString()): Promise<ProviderHealth> {
  if (!process.env["ZERNIO_API_KEY"]?.trim()) return missingKey("zernio", checkedAt);
  try {
    const result = await getZernioClient().v2.profiles.listProfiles({ query: { limit: 1 } });
    return {
      provider: "zernio", status: "healthy", checkedAt, lastErrorCode: null,
      metadata: { authenticated: true, visibleProfiles: result.data?.length ?? 0, apiVersion: 2 },
    };
  } catch (error) {
    console.error("Zernio provider health check failed", error);
    const code = error instanceof ZernioV2Error ? error.code : "request_failed";
    return failed("zernio", checkedAt, code, error instanceof Error ? error.message : "Zernio health check failed.");
  }
}

export async function checkOpenRouterHealth(checkedAt = new Date().toISOString()): Promise<ProviderHealth> {
  const key = process.env["OPENROUTER_API_KEY"]?.trim();
  if (!key) return missingKey("openrouter", checkedAt);
  try {
    const { response, body } = await readJson("https://openrouter.ai/api/v1/key", key);
    if (response.status === 401 || response.status === 403) return failed("openrouter", checkedAt, "authentication_failed", "OpenRouter rejected or disabled the API key.");
    if (!response.ok) return failed("openrouter", checkedAt, "provider_http_error", `OpenRouter returned HTTP ${response.status}.`);
    const data = (body["data"] ?? {}) as Record<string, unknown>;
    const disabled = data["disabled"] === true;
    return {
      provider: "openrouter", status: disabled ? "degraded" : "healthy", checkedAt,
      lastErrorCode: disabled ? "key_disabled" : null,
      metadata: { authenticated: true, keyDisabled: disabled, limitRemaining: data["limit_remaining"] ?? null, limit: data["limit"] ?? null, usage: data["usage"] ?? null, expiresAt: data["expires_at"] ?? null },
    };
  } catch (error) {
    console.error("OpenRouter provider health check failed", error);
    return failed("openrouter", checkedAt, (error as { code?: string }).code ?? "request_failed", error instanceof Error ? error.message : "OpenRouter health check failed.");
  }
}

export async function checkFlutterwaveHealth(checkedAt = new Date().toISOString()): Promise<ProviderHealth> {
  if (!process.env["FLUTTERWAVE_CLIENT_ID"]?.trim() || !process.env["FLUTTERWAVE_CLIENT_SECRET"]?.trim() || !process.env["FLUTTERWAVE_BASE_URL"]?.trim()) {
    return { provider: "flutterwave", status: "not_configured", checkedAt, lastErrorCode: "credentials_missing", metadata: { authenticated: false } };
  }
  const result = await checkFlutterwaveAuthentication();
  return {
    provider: "flutterwave", status: result.errorCode === "credentials_missing" ? "not_configured" : result.status,
    checkedAt, lastErrorCode: result.errorCode,
    metadata: { authenticated: result.status === "healthy", check: "oauth_client_credentials" },
  };
}

export async function checkAllProviderHealth(checkedAt = new Date().toISOString()) {
  return Promise.all([checkZernioHealth(checkedAt), checkOpenRouterHealth(checkedAt), checkFlutterwaveHealth(checkedAt)]);
}
