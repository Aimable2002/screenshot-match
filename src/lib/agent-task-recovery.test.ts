import { describe, expect, it } from "vitest";
import {
  canAutomaticallyResumeTask,
  classifyRecoverableAgentError,
  getCompletedAgentToolOutput,
  restoreAgentCheckpoint,
} from "./agent-task-recovery";

describe("controlled agent task recovery (non-publishing)", () => {
  it.each([
    ["402 insufficient provider balance", "provider_funding"],
    ["429 rate limit exceeded", "provider_rate_limit"],
    ["503 provider unavailable", "provider_unavailable"],
    ["ECONNRESET while calling provider", "network_interruption"],
  ] as const)("classifies %s as resumable for every account tier", (message, expected) => {
    // The policy intentionally has no plan/tier argument: free and paid tasks
    // receive identical continuation behavior.
    expect(classifyRecoverableAgentError(message)).toBe(expected);
    expect(canAutomaticallyResumeTask(expected, 0)).toBe(true);
  });

  it("restores the exact checkpoint and reuses a completed non-publishing tool result", async () => {
    const savedCheckpoint = {
      version: 1,
      stage: "model_loop",
      messages: [
        { role: "system", content: "You are a growth strategist." },
        { role: "user", content: "Assess my audience and recommend a campaign." },
        {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "call_analysis_1",
            type: "function",
            function: { name: "get_business_context", arguments: "{}" },
          }],
        },
      ],
      toolResults: [{ tool: "get_business_context", output: { audience: "local families" } }],
      toolCallsLog: [{ tool: "get_business_context", status: "succeeded" }],
      totalInputTokens: 410,
      totalOutputTokens: 96,
      totalProviderCost: 0.0042,
      providerOutcomeUnknown: false,
      providerUsageDetails: [{ component_type: "completion", provider_cost_usd: 0.0042 }],
      firstProviderRequestId: "req_nonpublishing_test",
      lastModel: "openrouter/auto",
      reply: "",
    };
    const restored = restoreAgentCheckpoint(savedCheckpoint, [
      { role: "user", content: "This fallback must not replace saved messages." },
    ]);
    const existingEvent = {
      status: "succeeded",
      output: { audience: "local families" },
    };
    let externalToolExecutions = 0;
    const cachedOutput = getCompletedAgentToolOutput(existingEvent);
    const output = cachedOutput ?? await (async () => {
      externalToolExecutions += 1;
      return { audience: "unexpected re-execution" };
    })();

    expect(restored.stage).toBe("model_loop");
    expect(restored.messages).toEqual(savedCheckpoint.messages);
    expect(restored.toolResults).toEqual(savedCheckpoint.toolResults);
    expect(restored.totalInputTokens).toBe(410);
    expect(restored.totalOutputTokens).toBe(96);
    expect(restored.totalProviderCost).toBe(0.0042);
    expect(output).toEqual({ audience: "local families" });
    expect(externalToolExecutions).toBe(0);
  });

  it("does not automatically resume ambiguous or permanent failures", () => {
    expect(classifyRecoverableAgentError("The provider outcome is unknown; usage may need reconciliation.")).toBeNull();
    expect(classifyRecoverableAgentError("Invalid campaign configuration")).toBeNull();
    expect(canAutomaticallyResumeTask("network_interruption", 1)).toBe(false);
    expect(canAutomaticallyResumeTask(null, 0)).toBe(false);
  });

  it("uses safe defaults for a missing or malformed checkpoint", () => {
    const restored = restoreAgentCheckpoint(
      { version: 99, messages: "not-an-array", totalInputTokens: -10 },
      [{ role: "user", content: "A new non-publishing task." }],
    );
    expect(restored.stage).toBe("prepare");
    expect(restored.messages).toEqual([{ role: "user", content: "A new non-publishing task." }]);
    expect(restored.totalInputTokens).toBe(0);
    expect(restored.lastModel).toBe("openrouter/auto");
  });
});
