import { createHmac, timingSafeEqual } from "node:crypto";
import { getAdminClient } from "./supabase-admin.server";

function verifySignature(rawBody: string, signature: string, secret: string) {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const supplied = signature.startsWith("sha256=") ? signature.slice(7) : signature;
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(supplied, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleZernioWebhook(request: Request) {
  const secret = process.env["ZERNIO_WEBHOOK_SECRET"];
  if (!secret) return new Response("Webhook secret is not configured.", { status: 503 });
  const rawBody = await request.text();
  const signature = request.headers.get("X-Zernio-Signature") ?? "";
  if (!verifySignature(rawBody, signature, secret)) return new Response("Invalid signature.", { status: 401 });

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return new Response("Invalid JSON.", { status: 400 });
  }
  const eventId = String(event["id"] ?? request.headers.get("X-Zernio-Event-Id") ?? "");
  const eventType = String(event["event"] ?? request.headers.get("X-Zernio-Event") ?? "");
  if (!eventId || !eventType) return new Response("Missing event identity.", { status: 400 });

  const profiles = Array.isArray(event["profiles"]) ? event["profiles"] as Array<Record<string, unknown>> : [];
  const externalId = profiles.find((profile) => typeof profile["externalId"] === "string")?.["externalId"];
  const businessId = typeof externalId === "string" && externalId.startsWith("kaliza-business:")
    ? externalId.slice("kaliza-business:".length)
    : null;

  const { error } = await getAdminClient().from("zernio_webhook_events").upsert({
    provider_event_id: eventId,
    event_type: eventType,
    business_id: businessId,
    payload: event,
    processing_status: "received",
  }, { onConflict: "provider_event_id", ignoreDuplicates: true });
  if (error) {
    console.error("Zernio webhook persistence failed", error.message);
    return new Response("Could not persist event.", { status: 500 });
  }
  // Acknowledge quickly; business-specific reconciliation runs from durable event storage.
  return new Response(null, { status: 204 });
}
