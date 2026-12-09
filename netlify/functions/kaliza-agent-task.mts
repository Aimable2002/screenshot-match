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
  let releaseRateLimitLease = true;

  try {
    const result = await processBusinessAgentRequest({ data: payload });
    if (!result.ok) {
      console.error("Kaliza agent task did not complete", {
        requestId: payload.requestId,
        businessId: payload.businessId,
        code: result.code,
      });
      if (result.code === "processing") {
        // Another worker owns the active lease. Do not fail its task or release
        // its business concurrency slot.
        releaseRateLimitLease = false;
      } else if (result.code !== "paused") {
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
    }
  } catch (error) {
    console.error("Kaliza agent background worker failed", {
      requestId: payload.requestId,
      error: error instanceof Error ? error.message : "Unknown worker failure",
    });
    // An unexpected exception can happen after a provider or Meta action has
    // succeeded. Keep credits/actions for reconciliation instead of falsely
    // marking the task failed or refunding it.
    const message = error instanceof Error ? error.message : "Unknown worker failure";
    const lower = message.toLowerCase();
    const pauseReason =
      /\b402\b|insufficient (provider )?(funds|balance)|payment required|provider balance/.test(lower) ? "provider_funding" :
      /\b429\b|rate.?limit|too many requests|temporarily throttled/.test(lower) ? "provider_rate_limit" :
      /\b5\d{2}\b|provider unavailable|service unavailable|temporarily unavailable/.test(lower) ? "provider_unavailable" :
      /network|econnreset|etimedout|timeout|fetch failed|connection refused/.test(lower) ? "network_interruption" : null;
    const { data: runningToolEvent } = await admin.from("agent_task_events")
      .select("id").eq("task_id", payload.requestId).eq("status", "running").limit(1).maybeSingle();
    const safelyResumable = Boolean(pauseReason) && !runningToolEvent;
    const { error: taskUpdateError } = await admin
      .from("agent_tasks")
      .update(safelyResumable ? {
        status: "paused",
        pause_reason: pauseReason,
        paused_at: completedAt,
        error_code: "worker_paused_" + pauseReason,
        completed_at: null,
        lease_expires_at: null,
        updated_at: completedAt,
      } : {
        status: "needs_attention",
        error_code: "worker_unhandled",
        completed_at: completedAt,
        lease_expires_at: null,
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
    const leaseRequestId = payload.rateLimitRequestId ?? payload.requestId;
    const { error: rateLimitUpdateError } = releaseRateLimitLease
      ? await admin
          .from("business_rate_limit_events")
          .update({ completed_at: new Date().toISOString() })
          .eq("request_id", leaseRequestId)
          .eq("bucket_key", "agent")
          .is("completed_at", null)
      : { error: null };
    if (rateLimitUpdateError) {
      console.error("Could not close agent rate-limit event", {
        requestId: leaseRequestId,
        error: rateLimitUpdateError.message,
      });
    } else if (releaseRateLimitLease) {
      await admin.from("agent_tasks")
        .update({ active_rate_limit_request_id: null })
        .eq("id", payload.requestId)
        .eq("active_rate_limit_request_id", leaseRequestId);
    }
  }

  return new Response(null, { status: 202 });
}
