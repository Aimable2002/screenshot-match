export type AgentPauseReason =
  | "provider_funding"
  | "provider_rate_limit"
  | "provider_unavailable"
  | "network_interruption"
  | "recoverable_tool_error";

export type AgentCheckpoint = {
  version: 1;
  stage: string;
  messages: Record<string, unknown>[];
  toolResults: Record<string, unknown>[];
  toolCallsLog: Record<string, unknown>[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalProviderCost: number;
  providerOutcomeUnknown: boolean;
  providerUsageDetails: Record<string, unknown>[];
  firstProviderRequestId: string | null;
  lastModel: string;
  reply: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const nonNegativeNumber = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};

/** Restore only durable, validated checkpoint values; use current request history for a new task. */
export function restoreAgentCheckpoint(
  saved: unknown,
  fallbackMessages: Record<string, unknown>[],
): AgentCheckpoint {
  const value = isRecord(saved) && saved["version"] === 1 ? saved : {};
  return {
    version: 1,
    stage: typeof value["stage"] === "string" ? value["stage"] : "prepare",
    messages: records(value["messages"]).length ? records(value["messages"]) : fallbackMessages,
    toolResults: records(value["toolResults"]),
    toolCallsLog: records(value["toolCallsLog"]),
    totalInputTokens: nonNegativeNumber(value["totalInputTokens"]),
    totalOutputTokens: nonNegativeNumber(value["totalOutputTokens"]),
    totalProviderCost: nonNegativeNumber(value["totalProviderCost"]),
    providerOutcomeUnknown: value["providerOutcomeUnknown"] === true,
    providerUsageDetails: records(value["providerUsageDetails"]),
    firstProviderRequestId: typeof value["firstProviderRequestId"] === "string" ? value["firstProviderRequestId"] : null,
    lastModel: typeof value["lastModel"] === "string" ? value["lastModel"] : "openrouter/auto",
    reply: typeof value["reply"] === "string" ? value["reply"] : "",
  };
}

/** Convert known transient failures into pause reasons; uncertain outcomes need reconciliation. */
export function classifyRecoverableAgentError(message: string): AgentPauseReason | null {
  const value = message.toLowerCase();
  if (/reserved credits remain held|did not confirm whether|unreadable response|outcome unknown|usage may need reconciliation/.test(value)) return null;
  if (/\b402\b|insufficient (provider )?(funds|balance)|payment required|provider balance/.test(value)) return "provider_funding";
  if (/\b429\b|rate.?limit|too many requests|temporarily throttled/.test(value)) return "provider_rate_limit";
  if (/\b5\d{2}\b|provider unavailable|service unavailable|temporarily unavailable/.test(value)) return "provider_unavailable";
  if (/network|econnreset|etimedout|timeout|fetch failed|connection refused/.test(value)) return "network_interruption";
  return null;
}

/** A running tool event may represent an external side effect whose outcome is unknown. */
export function canAutomaticallyResumeTask(
  pauseReason: AgentPauseReason | null,
  runningToolEventCount: number,
): boolean {
  return pauseReason !== null && runningToolEventCount === 0;
}

/** Return a previously confirmed tool output so a resumed task never replays that side effect. */
export function getCompletedAgentToolOutput(event: unknown): Record<string, unknown> | null {
  if (!isRecord(event) || event["status"] !== "succeeded" || !isRecord(event["output"])) return null;
  return event["output"];
}
