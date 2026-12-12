import { afterEach, describe, expect, it, vi } from "vitest";
import { providerJson } from "./provider-http.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("provider error boundary", () => {
  it("logs provider diagnostics on the server but exposes only a safe message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      message: "Forbidden",
      error: { code: "10403" },
    }), { status: 403 })));

    await expect(providerJson("https://provider.example/customers", {
      method: "POST",
    })).rejects.toMatchObject({
      message: "We couldn’t complete that request right now. Please try again.",
      status: 403,
    });

    expect(log).toHaveBeenCalledWith("[provider-request-failed]", expect.anything());
    const diagnostics = JSON.stringify(log.mock.calls);
    expect(diagnostics).toContain("10403");
    expect(diagnostics).toContain("POST /customers");
    expect(diagnostics).toContain("Forbidden");
  });
});
