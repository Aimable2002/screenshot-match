import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Kaliza advertising provider boundary", () => {
  it("maps a provider-neutral account operation through the configured Superclerk adapter", async () => {
    vi.resetModules();
    vi.stubEnv("KALIZA_ADVERTISING_PROVIDER", "superclerk");
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "itn_meta_1", appID: "meta-ads", status: "ready" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ providerAccountID: "act_123456", selected: true }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "succeeded", output: { id: "act_123456", currency: "USD" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { getAdvertisingProvider } = await import("./advertising-provider.server");
    const provider = getAdvertisingProvider();
    const result = await provider.execute("account.get", {
      accountId: provider.centralAccountReference(),
    });

    expect(provider.id).toBe("superclerk");
    expect(result).toMatchObject({ id: "act_123456", currency: "USD" });
    const request = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as { tool: string };
    expect(request.tool).toBe("meta_ads_get_account");
  });

  it("fails closed when an adapter has not been installed", async () => {
    vi.resetModules();
    vi.stubEnv("KALIZA_ADVERTISING_PROVIDER", "direct-meta");
    const { getAdvertisingProvider } = await import("./advertising-provider.server");
    expect(() => getAdvertisingProvider()).toThrow('Advertising provider "direct-meta" is not configured');
  });
});
