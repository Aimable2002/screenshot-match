import { constantTimeEqual, requiredEnv } from "../../src/lib/provider-http.server";
import { checkAllProviderHealth, checkFlutterwaveHealth, checkSuperclerkHealth } from "../../src/lib/provider-health.server";
import { getAdminClient } from "../../src/lib/supabase-admin.server";
import { centralMetaAccountId, runMetaTool } from "../../src/lib/superclerk.server";

type Stage = {
  status: "passed" | "failed" | "blocked";
  summary: string;
  details?: Record<string, unknown>;
};

function countItems(value: unknown, depth = 0): number | null {
  if (depth > 5 || value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.length;
  if (typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of ["items", "data", "campaigns", "accounts", "pages", "results"]) {
    const count = countItems(record[key], depth + 1);
    if (count !== null) return count;
  }
  return null;
}

function resource(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  for (const key of ["resource", "data", "result", "account"]) {
    const nested = record[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested))
      return resource(nested);
  }
  return record;
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : "Provider operation failed.";
  return message.replace(/(?:Bearer\s+)[^\s]+/gi, "Bearer [redacted]").slice(0, 300);
}

/** Authenticated, read-only diagnostics. No Meta assets are created, edited, activated or spent against. */
export default async function providerDiagnostics(request: Request) {
  if (request.method !== "POST")
    return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", Allow: "POST" },
    });

  const supplied = request.headers.get("x-kaliza-diagnostics-secret");
  let expected: string;
  try {
    expected = requiredEnv("KALIZA_DIAGNOSTICS_SECRET");
  } catch {
    return Response.json({ ok: false, error: "diagnostics_not_configured" }, { status: 503 });
  }
  if (!constantTimeEqual(supplied, expected))
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });

  let body: { provider?: string } = {};
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const provider = body.provider ?? "all";
  if (!["all", "superclerk", "openrouter", "bird", "flutterwave"].includes(provider))
    return Response.json({ ok: false, error: "unsupported_provider" }, { status: 400 });

  const checkedAt = new Date().toISOString();
  const results: Record<string, unknown> = {};

  if (provider === "all" || provider === "superclerk") {
    const stages: Record<string, Stage> = {};
    try {
      const check = await checkSuperclerkHealth(checkedAt);
      stages["apiAuthentication"] = {
        status: check.status === "healthy" ? "passed" : "failed",
        summary: check?.status === "healthy"
          ? "Superclerk API authentication succeeded."
          : "Superclerk API authentication or configuration failed.",
        details: { status: check.status, errorCode: check.lastErrorCode },
      };
    } catch (error) {
      stages["apiAuthentication"] = { status: "failed", summary: safeError(error) };
    }

    if (stages["apiAuthentication"]?.status === "passed") {
      try {
        const accounts = await runMetaTool("meta_ads_list_accounts", {});
        stages["metaAdAccounts"] = {
          status: "passed",
          summary: "Superclerk successfully queried connected Meta ad accounts.",
          details: { count: countItems(accounts) },
        };
      } catch (error) {
        stages["metaAdAccounts"] = { status: "failed", summary: safeError(error) };
      }

      try {
        const pages = await runMetaTool("meta_ads_list_promotable_pages", {});
        stages["facebookPages"] = {
          status: "passed",
          summary: "Superclerk successfully queried promotable Facebook Pages.",
          details: { count: countItems(pages) },
        };
      } catch (error) {
        stages["facebookPages"] = { status: "failed", summary: safeError(error) };
      }

      try {
        const account = resource(await runMetaTool("meta_ads_get_account", {
          accountId: centralMetaAccountId(),
        }));
        stages["centralAdAccount"] = {
          status: "passed",
          summary: "The selected central Meta ad account is readable through Superclerk.",
          details: {
            currency: typeof account["currency"] === "string" ? account["currency"] : null,
            accountStatus: account["account_status"] ?? null,
          },
        };
        const campaigns = await runMetaTool("meta_ads_list_campaigns", {
          accountId: centralMetaAccountId(),
        });
        stages["campaignRead"] = {
          status: "passed",
          summary: "Superclerk successfully queried campaigns from the central Meta ad account.",
          details: { count: countItems(campaigns) },
        };
      } catch (error) {
        if (!stages["centralAdAccount"]) {
          stages["centralAdAccount"] = { status: "failed", summary: safeError(error) };
        } else {
          stages["campaignRead"] = { status: "failed", summary: safeError(error) };
        }
      }
    } else {
      for (const name of ["metaAdAccounts", "facebookPages", "centralAdAccount", "campaignRead"]) {
        stages[name] = {
          status: "blocked",
          summary: "Blocked because Superclerk API authentication did not pass.",
        };
      }
    }

    const failed = Object.values(stages).some((stage) => stage.status === "failed");
    const blocked = Object.values(stages).some((stage) => stage.status === "blocked");
    results["superclerk"] = {
      status: failed || blocked ? "degraded" : "healthy",
      checkedAt,
      readOnly: true,
      stages,
    };
  }

  if (provider === "all" || provider === "flutterwave") {
    const flutterwave = await checkFlutterwaveHealth(checkedAt);
    const { error: persistenceError } = await getAdminClient().from("integration_health").upsert({
      provider: "flutterwave",
      status: flutterwave.status,
      last_checked_at: checkedAt,
      ...(flutterwave.status === "healthy" ? { last_success_at: checkedAt } : {}),
      last_error_code: flutterwave.lastErrorCode,
      metadata: flutterwave.metadata,
    });
    results["flutterwave"] = {
      ...flutterwave,
      readOnly: true,
      healthRecordUpdated: !persistenceError,
      ...(persistenceError ? { persistenceError: "Flutterwave health result could not be saved." } : {}),
    };
  }

  if (provider === "all" || provider === "openrouter" || provider === "bird") {
    const checks = await checkAllProviderHealth(checkedAt);
    const selected = checks.filter((item) =>
      provider === "all" ? !["superclerk", "flutterwave"].includes(item.provider) : item.provider === provider
    );
    results["providerHealth"] = selected.map((item) => ({
      provider: item.provider,
      status: item.status,
      checkedAt: item.checkedAt,
      errorCode: item.lastErrorCode,
      metadata: item.metadata,
    }));
  }

  const superclerkStatus = (results["superclerk"] as { status?: string } | undefined)?.status;
  const flutterwaveStatus = (results["flutterwave"] as { status?: string } | undefined)?.status;
  const providerStatuses = results["providerHealth"] as Array<{ status: string }> | undefined;
  const ok = provider === "superclerk" ? superclerkStatus === "healthy" :
    provider === "flutterwave" ? flutterwaveStatus === "healthy" :
    provider === "all" ? superclerkStatus === "healthy" && flutterwaveStatus === "healthy" &&
      (providerStatuses?.every((item) => item.status === "healthy") ?? false) :
    (providerStatuses?.every((item) => item.status === "healthy") ?? false);

  return Response.json({ ok, checkedAt, provider, results }, { status: 200 });
}
