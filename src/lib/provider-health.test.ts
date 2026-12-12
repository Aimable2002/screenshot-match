import { afterEach, describe, expect, it, vi } from "vitest";

const listProfiles = vi.hoisted(() => vi.fn());
vi.mock("@zernio/node", () => ({
  default: class {
    v2 = { profiles: { listProfiles } };
  },
  ZernioV2Error: class extends Error {
    status = 401;
    code = "invalid_credentials";
    accepted = false;
  },
}));

import { checkAllProviderHealth, checkFlutterwaveHealth, checkOpenRouterHealth, checkZernioHealth } from "./provider-health.server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  listProfiles.mockReset();
});

describe("provider health checks", () => {
  it("checks Zernio API v2 with a read-only profile listing", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "zernio_test_key");
    listProfiles.mockResolvedValue({ data: [{ id: "prof_1" }] });
    await expect(checkZernioHealth("2026-12-12T12:00:00.000Z")).resolves.toMatchObject({
      provider: "zernio",
      status: "healthy",
      metadata: { authenticated: true, visibleProfiles: 1, apiVersion: 2 },
    });
    expect(listProfiles).toHaveBeenCalledWith({ query: { limit: 1 } });
  });

  it("marks Zernio as not configured when the key is absent", async () => {
    await expect(checkZernioHealth()).resolves.toMatchObject({
      provider: "zernio",
      status: "not_configured",
      lastErrorCode: "api_key_missing",
    });
  });

  it("reports invalid OpenRouter credentials as degraded", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "invalid");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    await expect(checkOpenRouterHealth()).resolves.toMatchObject({
      provider: "openrouter", status: "degraded", lastErrorCode: "authentication_failed",
    });
  });

  it("checks Flutterwave OAuth without creating a payment", async () => {
    vi.stubEnv("FLUTTERWAVE_CLIENT_ID", "fw_client");
    vi.stubEnv("FLUTTERWAVE_CLIENT_SECRET", "fw_secret");
    vi.stubEnv("FLUTTERWAVE_BASE_URL", "https://developersandbox-api.flutterwave.com");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "fw_access", expires_in: 600 }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(checkFlutterwaveHealth("2026-12-12T12:00:00.000Z")).resolves.toMatchObject({
      provider: "flutterwave", status: "healthy", lastErrorCode: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("checks all providers without initiating any write operation", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "zernio_test_key");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    listProfiles.mockResolvedValue({ data: [] });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { disabled: false, limit_remaining: 12 } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "fw_access", expires_in: 600 }), { status: 200 })));
    vi.stubEnv("FLUTTERWAVE_CLIENT_ID", "fw_client");
    vi.stubEnv("FLUTTERWAVE_CLIENT_SECRET", "fw_secret");
    vi.stubEnv("FLUTTERWAVE_BASE_URL", "https://developersandbox-api.flutterwave.com");
    const result = await checkAllProviderHealth("2026-12-12T12:00:00.000Z");
    expect(result.map((item) => item.provider)).toEqual(["zernio", "openrouter", "flutterwave"]);
    expect(result.map((item) => item.status)).toEqual(["healthy", "healthy", "healthy"]);
  });
});
