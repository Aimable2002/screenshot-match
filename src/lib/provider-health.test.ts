import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAllProviderHealth, checkBirdHealth, checkFlutterwaveHealth, checkOpenRouterHealth, checkSuperclerkHealth } from "./provider-health.server";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("live provider health checks", () => {
  it("checks all configured providers directly without invoking billable or write operations", async () => {
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_live_key");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-live");
    vi.stubEnv("BIRD_API_KEY", "bk_eu1_live");
    vi.stubEnv("FLUTTERWAVE_CLIENT_ID", "fw_client");
    vi.stubEnv("FLUTTERWAVE_CLIENT_SECRET", "fw_secret");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "c1", appID: "meta-ads", status: "ready" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { disabled: false, limit_remaining: 12, usage: 3 } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "p1", senders: [{ id: "s1" }] }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "fw_access", expires_in: 600 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await checkAllProviderHealth("2026-12-11T12:00:00.000Z");
    expect(result.map((item) => item.status)).toEqual(["healthy", "healthy", "healthy", "healthy"]);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "https://api.superclerk.com/v1/connections?limit=50",
      "https://openrouter.ai/api/v1/key",
      "https://eu1.platform.bird.com/v1/sms/messaging-profiles?limit=50",
      "https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token",
    ]);
    for (const call of fetchMock.mock.calls.slice(0, 3)) expect(call[1]).toMatchObject({ method: "GET" });
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({ method: "POST" });
  });


  it("reports missing Flutterwave credentials as not configured", async () => {
    await expect(checkFlutterwaveHealth()).resolves.toMatchObject({
      provider: "flutterwave",
      status: "not_configured",
      lastErrorCode: "credentials_missing",
    });
  });

  it("checks Flutterwave OAuth without creating a payment", async () => {
    vi.stubEnv("FLUTTERWAVE_CLIENT_ID", "fw_client_oauth_test");
    vi.stubEnv("FLUTTERWAVE_CLIENT_SECRET", "fw_secret");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "fw_access", expires_in: 600 }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(checkFlutterwaveHealth("2026-12-11T12:00:00.000Z")).resolves.toMatchObject({
      provider: "flutterwave",
      status: "healthy",
      lastErrorCode: null,
      metadata: { authenticated: true, check: "oauth_client_credentials" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token",
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("separates a valid Superclerk key from missing Meta connection readiness", async () => {
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_live_key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 })));
    await expect(checkSuperclerkHealth()).resolves.toMatchObject({ status: "healthy", metadata: { authenticated: true, connectionReadiness: "no_ready_meta_connection" } });
  });

  it("reports invalid OpenRouter credentials as degraded", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "invalid");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    await expect(checkOpenRouterHealth()).resolves.toMatchObject({ status: "degraded", lastErrorCode: "authentication_failed" });
  });

  it("distinguishes Bird authentication from missing read permissions", async () => {
    vi.stubEnv("BIRD_API_KEY", "bk_eu1_live");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 403 })));
    await expect(checkBirdHealth()).resolves.toMatchObject({ status: "degraded", lastErrorCode: "permission_missing" });
  });

  it("marks missing keys as not configured rather than healthy", async () => {
    const result = await checkAllProviderHealth();
    expect(result.map((item) => item.status)).toEqual(["not_configured", "not_configured", "not_configured", "not_configured"]);
  });
});
