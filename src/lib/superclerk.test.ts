import { afterEach, describe, expect, it, vi } from "vitest";

const { selectedConnectionId } = vi.hoisted(() => ({ selectedConnectionId: { value: null as string | null } }));
vi.mock("./supabase-admin.server", () => ({
  getAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { superclerk_meta_connection_id: selectedConnectionId.value },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

afterEach(() => {
  selectedConnectionId.value = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Superclerk Meta connection discovery", () => {
  it("discovers the ready Meta connection and selected ad account from the API key", async () => {
    vi.resetModules();
    const { centralMetaAccountId, runMetaTool } = await import("./superclerk.server");
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "itn_meta_1", appID: "meta-ads", status: "ready" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ providerAccountID: "act_123456", selected: true }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "succeeded", output: { id: "act_123456", currency: "USD" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runMetaTool("meta_ads_get_account", { accountId: centralMetaAccountId() });
    expect(result).toMatchObject({ id: "act_123456", currency: "USD" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.superclerk.com/v1/connections?limit=50");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.superclerk.com/v1/connections/itn_meta_1/accounts");
    const body = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as { connectionID: string; input: { accountId: string } };
    expect(body.connectionID).toBe("itn_meta_1");
    expect(body.input.accountId).toBe("act_123456");
  });

  it("refuses ambiguous Meta connections instead of choosing one silently", async () => {
    vi.resetModules();
    const { centralMetaAccountId, runMetaTool } = await import("./superclerk.server");
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_test-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [
      { id: "itn_meta_1", appID: "meta-ads", status: "ready" },
      { id: "itn_meta_2", appID: "meta-ads", status: "ready" },
    ] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(runMetaTool("meta_ads_get_account", { accountId: centralMetaAccountId() })).rejects.toThrow("Multiple ready Meta Ads connections");
  });

  it("uses the Admin-selected ready connection when multiple Meta connections exist", async () => {
    vi.resetModules();
    selectedConnectionId.value = "itn_meta_2";
    const { centralMetaAccountId, runMetaTool } = await import("./superclerk.server");
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [
        { id: "itn_meta_1", appID: "meta-ads", status: "ready" },
        { id: "itn_meta_2", appID: "meta-ads", status: "ready" },
      ] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "succeeded", output: { id: "act_987654" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runMetaTool("meta_ads_get_account", { accountId: "act_987654" });
    expect(result).toMatchObject({ id: "act_987654" });
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { connectionID: string };
    expect(body.connectionID).toBe("itn_meta_2");
  });

  it("rejects an Admin-selected connection that is no longer ready", async () => {
    vi.resetModules();
    selectedConnectionId.value = "itn_meta_removed";
    const { centralMetaAccountId, runMetaTool } = await import("./superclerk.server");
    vi.stubEnv("SUPERCLERK_API_KEY", "sc_test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [
      { id: "itn_meta_1", appID: "meta-ads", status: "ready" },
    ] }), { status: 200 })));
    await expect(runMetaTool("meta_ads_get_account", { accountId: centralMetaAccountId() }))
      .rejects.toThrow("no longer ready");
  });
});
