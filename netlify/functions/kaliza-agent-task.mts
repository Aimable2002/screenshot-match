import { constantTimeEqual, requiredEnv } from "../../src/lib/provider-http.server";
import { processBusinessAgentRequest, type AgentRequest } from "../../src/lib/agent.functions";
import { getAdminClient } from "../../src/lib/supabase-admin.server";

export const config = { background: true };

/**
 * Protected Netlify background worker for queued business-agent tasks.
 * The public server function validates the user's Supabase token and business ownership again.
 */
export default async function processAgentTask(request: Request) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const suppliedSecret = request.headers.get("x-kaliza-worker-secret");
  if (!constantTimeEqual(suppliedSecret, requiredEnv("KALIZA_WORKER_SECRET"))) {
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: AgentRequest;
  try {
    payload = (await request.json()) as AgentRequest;
  } catch {
    return new Response("Invalid task payload", { status: 400 });
  }

  const admin = getAdminClient();
  const completedAt = new Date().toISOString();

  try {
    const result = await processBusinessAgentRequest({ data: payload });
    if (!result.ok) {
      console.error("Kaliza agent task did not complete", {
        requestId: payload.requestId,
        businessId: payload.businessId,
        code: result.code,
      });
      // The agent service may already have finalized the task. Only transition a
      // still-processing task so a terminal state is never overwritten.
      const { error } = await admin
        .from("agent_tasks")
        .update({
          status: "failed",
          error_code: result.code,
          completed_at: completedAt,
          updated_at: completedAt,
        })
        .eq("id", payload.requestId)
        .in("status", ["queued", "processing"]);
      if (error) {
        console.error("Could not persist failed agent task state", {
          requestId: payload.requestId,
          error: error.message,
        });
      }
    }
  } catch (error) {
    console.error("Kaliza agent background worker failed", {
      requestId: payload.requestId,
      error: error instanceof Error ? error.message : "Unknown worker failure",
    });
    // An unexpected exception can happen after a provider or Meta action has
    // succeeded. Keep credits/actions for reconciliation instead of falsely
    // marking the task failed or refunding it.
    const { error: taskUpdateError } = await admin
      .from("agent_tasks")
      .update({
        status: "needs_attention",
        error_code: "worker_unhandled",
        completed_at: completedAt,
        updated_at: completedAt,
      })
      .eq("id", payload.requestId)
      .in("status", ["queued", "processing"]);
    if (taskUpdateError) {
      console.error("Could not persist agent reconciliation state", {
        requestId: payload.requestId,
        error: taskUpdateError.message,
      });
    }
  } finally {
    const { error: rateLimitUpdateError } = await admin
      .from("business_rate_limit_events")
      .update({ completed_at: new Date().toISOString() })
      .eq("request_id", payload.requestId)
      .eq("bucket_key", "agent")
      .is("completed_at", null);
    if (rateLimitUpdateError) {
      console.error("Could not close agent rate-limit event", {
        requestId: payload.requestId,
        error: rateLimitUpdateError.message,
      });
    }
  }

  return new Response(null, { status: 202 });
}
