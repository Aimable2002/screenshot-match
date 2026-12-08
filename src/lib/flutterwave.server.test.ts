import { afterEach, describe, expect, it, vi } from "vitest";
import { createFlutterwaveOrder } from "./flutterwave.server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Flutterwave v4 card checkout", () => {
  it("creates a hosted card order through the v4 API", async () => {
    vi.stubEnv("FLUTTERWAVE_CLIENT_ID", "test-client");
    vi.stubEnv("FLUTTERWAVE_CLIENT_SECRET", "test-secret");
    vi.stubEnv("FLUTTERWAVE_BASE_URL", "https://developersandbox-api.flutterwave.com");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "v4-token", expires_in: 3600 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: "success",
        data: { id: "ord_123", status: "pending", next_action: { type: "redirect_url", redirect_url: { url: "https://checkout.flutterwave.test/order" } } },
      }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const order = await createFlutterwaveOrder({
      amount: 10,
      currency: "USD",
      reference: "KZ-SUB-123456",
      email: "customer@example.com",
      redirectUrl: "https://kaliza.app/app/billing",
      paymentMethod: "card",
      customer: {
        fullName: "Kaliza Customer", phoneCountryCode: "250", phoneNumber: "788123456",
        city: "Kigali", country: "RW", line1: "KG 1 Ave", postalCode: "00000", state: "Kigali",
      },
    });
    expect(order).toMatchObject({ orderId: "ord_123", checkoutUrl: "https://checkout.flutterwave.test/order" });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://developersandbox-api.flutterwave.com/orchestration/direct-orders");
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { payment_method: { type: string } };
    expect(body.payment_method.type).toBe("card");
  });
});
