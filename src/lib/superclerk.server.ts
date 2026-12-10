import { requiredEnv, requestId } from "./provider-http.server";
import { AdvertisingProviderError, type AdvertisingOperation, type AdvertisingProvider } from "./advertising-provider.contract";

const API = "https://api.superclerk.com/v1";
type RunResult = {
  id?: string;
  status?: string;
  output?: unknown;
  message?: string;
  error?: { kind?: string; message?: string };
  [key: string]: unknown;
};

export class SuperclerkRunError extends AdvertisingProviderError {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "SuperclerkRunError";
  }
}

export function isSuperclerkOutcomeUnknown(error: unknown) {
  return error instanceof SuperclerkRunError && error.kind === "outcome_unknown";
}

const READ_ONLY_TOOLS = new Set([
  "meta_ads_list_accounts",
  "meta_ads_list_promotable_pages",
  "meta_ads_list_campaigns",
  "meta_ads_get_insights",
  "meta_ads_get_campaign",
  "meta_ads_list_ad_sets",
  "meta_ads_list_ads",
  "meta_ads_check_setup",
  "meta_ads_get_account",
]);

async function stableIdempotencyUuid(value?: string) {
  if (!value) return requestId();
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  digest[6] = (digest[6]! & 0x0f) | 0x40;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Executes an allowlisted Meta tool and follows Superclerk's async Location URL when needed. */
export async function runMetaTool(
  tool: string,
  input: Record<string, unknown>,
  idempotencyKey?: string,
) {
  const allowed = new Set([
    "meta_ads_list_accounts",
    "meta_ads_list_promotable_pages",
    "meta_ads_list_campaigns",
    "meta_ads_get_insights",
    "meta_ads_get_campaign",
    "meta_ads_create_campaign",
    "meta_ads_set_campaign_status",
    "meta_ads_update_campaign",
    "meta_ads_list_ad_sets",
    "meta_ads_list_ads",
    "meta_ads_check_setup",
    "meta_ads_launch_campaign",
    "meta_ads_get_account",
    "meta_ads_create_ad_set",
    "meta_ads_create_ad_creative",
    "meta_ads_create_ad",
    "meta_ads_set_ad_set_status",
    "meta_ads_set_ad_status",
  ]);
  if (!allowed.has(tool)) throw new Error("This Meta operation is not enabled in Kaliza.");
  const connectionID = await getMetaConnectionId();
  const resolvedInput = { ...input };
  if (resolvedInput["accountId"] === META_ACCOUNT_AUTO) {
    const response = await fetch(`${API}/connections/${encodeURIComponent(connectionID)}/accounts`, {
      headers: { Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`Superclerk could not list selected Meta ad accounts (${response.status}).`);
    const payload = await response.json() as { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
    const accounts = payload.items ?? payload.data ?? [];
    const selected = accounts.filter((item) => item["selected"] === true);
    const candidates = selected.length ? selected : accounts.length === 1 ? accounts : [];
    if (candidates.length !== 1) throw new Error("Select exactly one central Meta ad account in Superclerk before launching campaigns.");
    const accountId = candidates[0]!["providerAccountID"] ?? candidates[0]!["accountId"] ?? candidates[0]!["id"];
    if (typeof accountId !== "string" || !accountId.startsWith("act_")) throw new Error("Superclerk returned an invalid Meta ad-account identifier.");
    resolvedInput["accountId"] = accountId;
  }
  if (resolvedInput["pageId"] === META_PAGE_AUTO) {
    const pages = await runMetaTool("meta_ads_list_promotable_pages", {});
    const pageId = findProviderId(pages, ["pageId", "page_id", "id"], "");
    if (!pageId) throw new Error("Superclerk could not discover a promotable Facebook Page. Connect a Page with advertising permissions in Superclerk.");
    resolvedInput["pageId"] = pageId;
  }
  const headers = {
    Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    "Idempotency-Key": await stableIdempotencyUuid(idempotencyKey),
  };
  const isWrite = !READ_ONLY_TOOLS.has(tool);
  let response: Response;
  try {
    response = await fetch(`${API}/tools/runs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tool, connectionID, input: resolvedInput }),
      signal: AbortSignal.timeout(45000),
    });
  } catch (error) {
    if (isWrite)
      throw new SuperclerkRunError(
        "outcome_unknown",
        "Superclerk did not confirm the Meta write. Check provider state before retrying.",
      );
    throw error;
  }
  let bodyText: string;
  try {
    bodyText = await response.text();
  } catch {
    if (isWrite)
      throw new SuperclerkRunError(
        "outcome_unknown",
        "Superclerk accepted the Meta request but its response could not be read.",
      );
    throw new Error("Superclerk response could not be read.");
  }
  let body: RunResult = {};
  try {
    body = bodyText ? (JSON.parse(bodyText) as RunResult) : {};
  } catch {
    if (isWrite)
      throw new SuperclerkRunError(
        "outcome_unknown",
        "Superclerk returned an unreadable result for a Meta write.",
      );
    throw new Error("Superclerk returned an unreadable response.");
  }
  if (!response.ok) {
    const message =
      typeof body["message"] === "string"
        ? String(body["message"])
        : `Superclerk request failed (${response.status})`;
    const kind =
      isWrite && response.status >= 500
        ? "outcome_unknown"
        : (body.error?.kind ?? "provider_rejected");
    if (kind === "outcome_unknown" || body.error?.kind) throw new SuperclerkRunError(kind, message);
    throw new Error(message);
  }
  if (body.error)
    throw new SuperclerkRunError(
      body.error.kind ?? "provider_error",
      body.error.message ?? "Superclerk operation failed",
    );
  const location = response.headers.get("Location");
  if (response.status === 202 && !location && isWrite)
    throw new SuperclerkRunError(
      "outcome_unknown",
      "Superclerk accepted the Meta write but did not return a poll location.",
    );
  if (response.status === 202 && location) {
    let pollUrl: URL;
    try {
      pollUrl = new URL(location, API);
    } catch {
      throw new SuperclerkRunError(
        "outcome_unknown",
        "Superclerk returned an invalid run location for a Meta write.",
      );
    }
    if (pollUrl.origin !== new URL(API).origin)
      throw new SuperclerkRunError(
        "outcome_unknown",
        "Superclerk returned an untrusted run location for a Meta write.",
      );
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      let poll: Response;
      try {
        poll = await fetch(pollUrl, {
          headers: { Authorization: headers.Authorization, Accept: "application/json" },
          signal: AbortSignal.timeout(20000),
        });
      } catch {
        if (isWrite)
          throw new SuperclerkRunError(
            "outcome_unknown",
            "The Meta write is still unresolved. Check provider state before retrying.",
          );
        throw new Error("Could not read Meta run status.");
      }
      let pollText: string;
      try {
        pollText = await poll.text();
      } catch {
        if (isWrite)
          throw new SuperclerkRunError(
            "outcome_unknown",
            "The Meta write status could not be read. Check provider state before retrying.",
          );
        throw new Error("Superclerk run status was unreadable.");
      }
      let result: RunResult = {};
      try {
        result = pollText ? (JSON.parse(pollText) as RunResult) : {};
      } catch {
        if (isWrite)
          throw new SuperclerkRunError(
            "outcome_unknown",
            "The Meta write status was unreadable. Check provider state before retrying.",
          );
        throw new Error("Superclerk run status was unreadable.");
      }
      if (!poll.ok) {
        if (isWrite && poll.status >= 500)
          throw new SuperclerkRunError(
            "outcome_unknown",
            "The Meta write status could not be confirmed. Check provider state before retrying.",
          );
        throw new Error(String(result["message"] ?? "Could not read Meta run status."));
      }
      if (result["error"]) {
        const providerError = result["error"] as { message?: string; kind?: string };
        throw new SuperclerkRunError(
          providerError.kind ?? "provider_error",
          providerError.message ?? "Meta operation failed.",
        );
      }
      if (result.status === "failed") throw new Error("Meta operation failed.");
      if (result.status === "succeeded" || result.status === "completed" || result.output)
        return result.output && typeof result.output === "object"
          ? (result.output as RunResult)
          : result;
    }
    if (isWrite)
      throw new SuperclerkRunError(
        "outcome_unknown",
        "The Meta write is still processing. Check provider state before retrying.",
      );
    throw new Error("The Meta operation is still processing. Retry the read later.");
  }
  if (body.status === "failed") throw new Error("Superclerk operation failed.");
  if (
    isWrite &&
    ["pending", "queued", "running", "processing"].includes(
      String(body.status ?? "").toLowerCase(),
    ) &&
    !body.output
  )
    throw new SuperclerkRunError(
      "outcome_unknown",
      "Superclerk has not confirmed completion of the Meta write. Check provider state before retrying.",
    );
  return body.output && typeof body.output === "object" ? (body.output as RunResult) : body;
}

const META_ACCOUNT_AUTO = "__KALIZA_AUTO_META_ACCOUNT__";
const META_PAGE_AUTO = "__KALIZA_AUTO_META_PAGE__";
let metaConnectionCache: { id: string; expiresAt: number } | null = null;

async function getMetaConnectionId() {
  if (metaConnectionCache && metaConnectionCache.expiresAt > Date.now()) return metaConnectionCache.id;
  const response = await fetch(`${API}/connections?limit=50`, {
    headers: { Authorization: `Bearer ${requiredEnv("SUPERCLERK_API_KEY")}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Superclerk could not list connected accounts (${response.status}).`);
  const payload = await response.json() as { items?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
  const items = payload.items ?? payload.data ?? [];
  const ready = items.filter((item) =>
    ["meta-ads", "meta_ads"].includes(String(item["appID"] ?? item["app_id"])) &&
    String(item["status"] ?? "").toLowerCase() === "ready" &&
    typeof item["id"] === "string",
  );
  if (ready.length !== 1) {
    if (ready.length === 0) throw new Error("No ready Meta Ads connection was found. Connect the central Meta ad account in Superclerk first.");
    throw new Error("More than one Meta Ads connection is available. Keep one central Kaliza Meta connection or select the intended connection in Superclerk.");
  }
  const id = String(ready[0]!["id"]);
  metaConnectionCache = { id, expiresAt: Date.now() + 5 * 60_000 };
  return id;
}

function findProviderId(value: unknown, preferredKeys: string[], prefix: string): string | null {
  if (Array.isArray(value)) {
    for (const item of value) { const found = findProviderId(item, preferredKeys, prefix); if (found) return found; }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of preferredKeys) {
    const candidate = record[key];
    if (typeof candidate === "string" && (!prefix || candidate.startsWith(prefix))) return candidate;
  }
  for (const child of Object.values(record)) {
    const found = findProviderId(child, preferredKeys, prefix);
    if (found) return found;
  }
  return null;
}

export function centralMetaAccountId() {
  return META_ACCOUNT_AUTO;
}

export function centralMetaPageId() {
  return META_PAGE_AUTO;
}


const SUPERCLERK_OPERATION_MAP: Record<AdvertisingOperation, string> = {
  "account.get": "meta_ads_get_account",
  "campaign.create": "meta_ads_create_campaign",
  "campaign.get": "meta_ads_get_campaign",
  "campaigns.list": "meta_ads_list_campaigns",
  "campaign.insights.get": "meta_ads_get_insights",
  "campaign.status.set": "meta_ads_set_campaign_status",
  "adset.create": "meta_ads_create_ad_set",
  "adset.status.set": "meta_ads_set_ad_set_status",
  "creative.create": "meta_ads_create_ad_creative",
  "ad.create": "meta_ads_create_ad",
  "ad.status.set": "meta_ads_set_ad_status",
};

export function createSuperclerkAdvertisingProvider(): AdvertisingProvider {
  return {
    id: "superclerk",
    async execute(operation, input, idempotencyKey) {
      return runMetaTool(SUPERCLERK_OPERATION_MAP[operation], input, idempotencyKey);
    },
    centralAccountReference: centralMetaAccountId,
    centralPageReference: centralMetaPageId,
  };
}
