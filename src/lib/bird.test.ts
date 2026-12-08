import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Bird API-key integration", () => {
  it("derives the regional host from the API key and creates a managed verification", async () => {
    vi.resetModules();
    const { checkBirdVerification, createBirdVerification, sendBirdSms } = await import("./bird.server");
    vi.stubEnv("BIRD_API_KEY", "bk_eu1_test-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "vrf_123", status: "pending" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(createBirdVerification("+250788123456", "phone-verification:123")).resolves.toMatchObject({ id: "vrf_123", status: "pending" });
    expect(fetchMock).toHaveBeenCalledWith("https://eu1.platform.bird.com/v1/verify/verifications", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: "Bearer bk_eu1_test-key", "Idempotency-Key": "phone-verification:123" }),
      body: JSON.stringify({ to: { phone_number: "+250788123456" }, options: { channels: ["sms"] }, metadata: { source: "kaliza-phone-verification" } }),
    }));
  });

  it("checks managed OTPs by recipient without a workspace or verification ID", async () => {
    vi.resetModules();
    const { checkBirdVerification, createBirdVerification, sendBirdSms } = await import("./bird.server");
    vi.stubEnv("BIRD_API_KEY", "bk_eu1_test-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(checkBirdVerification("+250788123456", "123456", "challenge-123")).resolves.toMatchObject({ success: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://eu1.platform.bird.com/v1/verify/verifications/check");
  });

  it("sends custom transactional SMS through an auto-discovered messaging profile", async () => {
    vi.resetModules();
    const { checkBirdVerification, createBirdVerification, sendBirdSms } = await import("./bird.server");
    vi.stubEnv("BIRD_API_KEY", "bk_eu1_test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "mpr_123", name: "Kaliza", senders: [{ country_code: "RW", sender_id: "snd_123" }], default_category: "transactional" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "sms_123", status: "accepted" }), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendBirdSms({ to: "+250788123456", body: "Payment confirmed.", idempotencyKey: "payment:123:sms" });
    expect(result).toMatchObject({ id: "sms_123" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://eu1.platform.bird.com/v1/sms/messaging-profiles?limit=50");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://eu1.platform.bird.com/v1/sms/messages");
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ messaging_profile_id: "mpr_123", category: "transactional" });
  });

  it("does not require or accept a manually configured regional base URL", async () => {
    vi.resetModules();
    const { checkBirdVerification, createBirdVerification, sendBirdSms } = await import("./bird.server");
    vi.stubEnv("BIRD_API_KEY", "bk_us1_test-key");
    vi.stubEnv("BIRD_SMS_ORIGINATOR", "Kaliza");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "sms_123" }), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendBirdSms({ to: "+15551234567", body: "Test", idempotencyKey: "test:sms" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://us1.platform.bird.com/v1/sms/messages");
  });

  it("requires a configured messaging profile when no sender override exists", async () => {
    vi.resetModules();
    const { checkBirdVerification, createBirdVerification, sendBirdSms } = await import("./bird.server");
    vi.stubEnv("BIRD_API_KEY", "bk_eu1_test-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendBirdSms({ to: "+250788123456", body: "Test", idempotencyKey: "test:sms" })).rejects.toThrow("Create one Bird SMS messaging profile");
  });
});
