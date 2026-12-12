export type ProviderJson = Record<string, unknown>;

export class ProviderRequestError extends Error {
  readonly status: number | null;
  readonly outcomeUnknown: boolean;
  constructor(message: string, status: number | null, outcomeUnknown: boolean) {
    super(message);
    this.name = "ProviderRequestError";
    this.status = status;
    this.outcomeUnknown = outcomeUnknown;
  }
}

export async function providerJson<T extends object = ProviderJson>(
  url: string,
  init: RequestInit,
  options: { outcomeUnknownOnNetwork?: boolean; outcomeUnknownOnHttpError?: boolean } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(30000) });
  } catch (error) {
    console.error("[provider-network-failed]", error);
    throw new ProviderRequestError(
      "A connected service is temporarily unavailable. Please try again.",
      null,
      options.outcomeUnknownOnNetwork ?? false,
    );
  }
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    console.error("[provider-response-read-failed]", { status: response.status, error });
    throw new ProviderRequestError(
      "A connected service returned an unreadable response. Please try again.",
      response.status,
      options.outcomeUnknownOnHttpError ?? false,
    );
  }
  let payload: unknown = {};
  let parseFailed = false;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    parseFailed = true;
    payload = { message: text.slice(0, 500) };
  }
  if (parseFailed && response.ok) {
    throw new ProviderRequestError(
      "Provider accepted the request but returned an unreadable response.",
      response.status,
      options.outcomeUnknownOnHttpError ?? false,
    );
  }
  if (!response.ok) {
    const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const nestedError = body["error"] && typeof body["error"] === "object"
      ? body["error"] as Record<string, unknown>
      : {};
    const providerMessage = body["message"] ?? nestedError["message"];
    const providerCode = nestedError["code"] ?? body["code"];
    const endpoint = (() => {
      try { return `${init.method ?? "GET"} ${new URL(url).pathname}`; }
      catch { return init.method ?? "GET"; }
    })();
    const detail = typeof providerMessage === "string" && providerMessage.trim()
      ? providerMessage.trim()
      : "Provider request failed";
    const code = typeof providerCode === "string" && providerCode.trim() ? providerCode.trim() : null;
    const outcomeUnknown = response.status >= 500 && (options.outcomeUnknownOnHttpError ?? false);
    // Keep integration diagnostics in server logs only. Provider messages, codes and
    // endpoint paths must never become exception messages serialized to the browser.
    console.error("[provider-request-failed]", {
      endpoint,
      status: response.status,
      code,
      message: detail.slice(0, 500),
    });
    throw new ProviderRequestError(
      "We couldn’t complete that request right now. Please try again.",
      response.status,
      outcomeUnknown,
    );
  }
  return payload as T;
}

export function requestId() {
  return crypto.randomUUID();
}

export function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

export function constantTimeEqual(a: string | null, b: string) {
  if (!a || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}
