import { describe, expect, it } from "vitest";
import {
  approvePrototypeCampaign,
  emptyDraft,
  validateDraftAnswer,
} from "@/features/agent/service";
describe("Kaliza prototype safeguards", () => {
  it("approving a completed proposal never launches a campaign or charges money", () => {
    const draft = {
      objective: "More store visits",
      market: "Cape Town",
      budget: "R500 over 7 days",
      destination: "Store location",
      creative: "Image",
      headline: "Hello",
      copy: "Visit us",
      audience: "Locals",
    };
    expect(approvePrototypeCampaign(draft)).toMatchObject({
      approved: true,
      launched: false,
      charged: 0,
    });
  });
  it("an incomplete proposal cannot be approved", () => {
    expect(approvePrototypeCampaign(emptyDraft()).approved).toBe(false);
  });
  it("rejects a zero campaign budget", () => {
    expect(validateDraftAnswer("budget", "R0")).not.toBeNull();
  });
});
