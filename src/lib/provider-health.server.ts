import { checkFlutterwaveAuthentication } from "./flutterwave.server";

type ProviderHealth = {
  provider: "superclerk" | "openrouter" | "bird" | "flutterwave";
  status: "healthy" | "degraded" | "not_configured";
  checkedAt: string;
  lastErrorCode: string | null;
  metadata: Record<string, unknown>;
};

async function readJson(url: string, apiKey: string) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw Object.assign(new Error("Provider could not be reached."), { code: "network_error" });
  }
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { /* status still identifies HTTP failure */ }
  return { response, body };
}

function missingKey(name: string, checkedAt: string): ProviderHealth {
  return { provider: name as ProviderHealth["provider"], status: "not_configured", checkedAt, lastErrorCode: "api_key_missing", metadata: {} };
}

function failed(provider: ProviderHealth["provider"], checkedAt: string, code: string, message: string, metadata: Record<string, unknown> = {}): ProviderHealth {
  return { provider, status: "degraded", checkedAt, lastErrorCode: code, metadata: { message: message.slice(0, 400), ...metadata } };
}

/** Checks provider authentication and configuration without creating jobs, messages, or ads. */
export async function checkSuperclerkHealth(checkedAt = new Date().toISOString()): Promise<ProviderHealth> {
  const key = process.env["SUPERCLERK_API_KEY"]?.trim();
  if (!key) return missingKey("superclerk", checkedAt);
  try {
    const { response, body } = await readJson("https://api.superclerk.com/v1/connections?limit=50", key);
    if (response.status === 401 || response.status === 403) return failed("superclerk", checkedAt, "authentication_failed", "Superclerk rejected the API key.");
    if (!response.ok) return failed("superclerk", checkedAt, "provider_http_error", `Superclerk returned HTTP ${response.status}.`);
    const raw = (body["items"] ?? body["data"] ?? []) as Array<Record<string, unknown>>;
    const metaConnections = Array.isArray(raw) ? raw.filter((item) => ["meta-ads", "meta_ads"].includes(String(item["appID"] ?? item["app_id"]))) : [];
    const ready = metaConnections.filter((item) => String(item["status"] ?? "").toLowerCase() === "ready");
    return {
      provider: "superclerk", status: "healthy", checkedAt, lastErrorCode: null,
      metadata: { authenticated: true, connectionCount: metaConnections.length, readyConnectionCount: ready.length, connectionReadiness: ready.length === 1 ? "ready" : ready.length === 0 ? "no_ready_meta_connection" : "multiple_ready_meta_connections" },
    };
  } catch (error) {
    return failed("superclerk", checkedAt, (error as { code?: string }).code ?? "request_failed", error instanceof Error ? error.message : "Superclerk health check failed.");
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
    const remaining = typeof data["limit_remaining"] === "number" ? data["limit_remaining"] : null;
    const disabled = data["disabled"] === true;
    return {
      provider: "openrouter", status: disabled ? "degraded" : "healthy", checkedAt,
      lastErrorCode: disabled ? "key_disabled" : null,
      metadata: { authenticated: true, keyDisabled: disabled, limitRemaining: remaining, limit: data["limit"] ?? null, usage: data["usage"] ?? null, expiresAt: data["expires_at"] ?? null },
    };
  } catch (error) {
    return failed("openrouter", checkedAt, (error as { code?: string }).code ?? "request_failed", error instanceof Error ? error.message : "OpenRouter health check failed.");
  }
}

export async function checkBirdHealth(checkedAt = new Date().toISOString()): Promise<ProviderHealth> {
  const key = process.env["BIRD_API_KEY"]?.trim();
  if (!key) return missingKey("bird", checkedAt);
  const region = /^bk_([a-z0-9]+)_/.exec(key)?.[1];
  if (!region) return failed("bird", checkedAt, "invalid_key_format", "Bird API key does not contain a recognized regional workspace prefix.");
  try {
    const { response, body } = await readJson(`https://${region}.platform.bird.com/v1/sms/messaging-profiles?limit=50`, key);
    if (response.status === 401) return failed("bird", checkedAt, "authentication_failed", "Bird rejected the API key.");
    if (response.status === 403) return failed("bird", checkedAt, "permission_missing", "Bird authenticated the request but this key lacks permission to read SMS messaging profiles.");
    if (!response.ok) return failed("bird", checkedAt, "provider_http_error", `Bird returned HTTP ${response.status}.`);
    const profiles = Array.isArray(body["data"]) ? body["data"] as Array<Record<string, unknown>> : [];
    const usable = profiles.filter((profile) => Array.isArray(profile["senders"]) && (profile["senders"] as unknown[]).length > 0);
    return {
      provider: "bird", status: "healthy", checkedAt, lastErrorCode: null,
      metadata: { authenticated: true, messagingProfileCount: profiles.length, usableMessagingProfileCount: usable.length, smsReadiness: usable.length ? "ready" : "no_usable_sender_profile" },
    };
  } catch (error) {
    return failed("bird", checkedAt, (error as { code?: string }).code ?? "request_failed", error instanceof Error ? error.message : "Bird health check failed.");
  }
}

export async function checkFlutterwaveHealth(checkedAt = new Date().toISOString()): Promise<ProviderHealth> {
  if (!process.env["FLUTTERWAVE_CLIENT_ID"]?.trim() || !process.env["FLUTTERWAVE_CLIENT_SECRET"]?.trim()) {
    return {
      provider: "flutterwave", status: "not_configured", checkedAt,
      lastErrorCode: "credentials_missing", metadata: { authenticated: false },
    };
  }
  const result = await checkFlutterwaveAuthentication();
  return {
    provider: "flutterwave",
    status: result.errorCode === "credentials_missing" ? "not_configured" : result.status,
    checkedAt,
    lastErrorCode: result.errorCode,
    metadata: { authenticated: result.status === "healthy", check: "oauth_client_credentials" },
  };
}

export async function checkAllProviderHealth(checkedAt = new Date().toISOString()) {
  return Promise.all([
    checkSuperclerkHealth(checkedAt),
    checkOpenRouterHealth(checkedAt),
    checkBirdHealth(checkedAt),
    checkFlutterwaveHealth(checkedAt),
  ]);
}
