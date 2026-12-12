import { checkAllProviderHealth, checkFlutterwaveHealth } from "../../src/lib/provider-health.server";
import { getAdminClient } from "../../src/lib/supabase-admin.server";

const supportedProviders = ["all", "zernio", "openrouter", "flutterwave"] as const;
type SupportedProvider = (typeof supportedProviders)[number];

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : "Provider operation failed.";
  return message.replace(/(?:Bearer\\s+)[^\\s]+/gi, "Bearer [redacted]").slice(0, 300);
}

/** Read-only diagnostics for the active providers. No campaigns, posts, messages or payments are created. */
export default async function providerDiagnostics(request: Request) {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", Allow: "POST" },
    });
  }

  let body: { provider?: string } = {};
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const requestedProvider = body.provider ?? "all";
  if (!supportedProviders.includes(requestedProvider as SupportedProvider)) {
    return Response.json({ ok: false, error: "unsupported_provider" }, { status: 400 });
  }
  const provider = requestedProvider as SupportedProvider;
  const checkedAt = new Date().toISOString();

  const checks = await checkAllProviderHealth(checkedAt);
  const selected = checks.filter((item) => provider === "all" || item.provider === provider);
  const results: Record<string, unknown> = {
    providerHealth: selected.map((item) => ({
      provider: item.provider,
      status: item.status,
      checkedAt: item.checkedAt,
      errorCode: item.lastErrorCode,
      metadata: item.metadata,
    })),
  };

  const flutterwave = selected.find((item) => item.provider === "flutterwave");
  if (flutterwave) {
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
      ...(persistenceError ? { persistenceError: safeError(persistenceError) } : {}),
    };
  }

  const ok = selected.length > 0 && selected.every((item) => item.status === "healthy");
  return Response.json({ ok, checkedAt, provider, results }, { status: 200 });
}
