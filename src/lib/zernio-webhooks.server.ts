import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

function decryptSecret(encoded: string) {
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length < 29) throw new Error("Stored Zernio webhook credential is invalid.");
  const key = createHash("sha256").update(requiredEnv("KALIZA_WORKER_SECRET")).digest();
  const iv = bytes.subarray(0, 12);
  const tag = bytes.subarray(12, 28);
  const ciphertext = bytes.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

function verifyStandardWebhook(rawBody: string, headers: Headers, secret: string) {
  const id = headers.get("webhook-id") ?? "";
  const timestamp = headers.get("webhook-timestamp") ?? "";
  const signatures = headers.get("webhook-signature") ?? "";
  const timestampNumber = Number(timestamp);
  if (!id || !Number.isFinite(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > 300) return false;
  const keyText = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let key: Buffer;
  try { key = Buffer.from(keyText, "base64"); } catch { return false; }
  if (!key.length) return false;
  const expected = createHash("sha256").update(
    Buffer.from(requireStandardWebhookMac(key, id, timestamp, rawBody), "hex"),
  ).digest("hex");
  const valid = signatures.split(" ").some((entry) => {
    const [version, value] = entry.split(",", 2);
    if (version !== "v1" || !value) return false;
    const supplied = Buffer.from(value, "base64");
    const candidate = Buffer.from(requireStandardWebhookMac(key, id, timestamp, rawBody), "hex");
    return supplied.length === candidate.length && timingSafeEqual(supplied, candidate);
  });
  void expected;
  return valid;
}

function requireStandardWebhookMac(key: Buffer, id: string, timestamp: string, body: string) {
  const { createHmac } = require("node:crypto") as typeof import("node:crypto");
  return createHmac("sha256", key).update(id + "." + timestamp + "." + body).digest("hex");
}

function findBusinessExternalId(value: unknown, depth = 0): string | null {
  if (depth > 8 || !value) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBusinessExternalId(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record["externalId"] === "string" && record["externalId"].startsWith("kaliza-business:")) return record["externalId"];
  for (const child of Object.values(record)) {
    const found = findBusinessExternalId(child, depth + 1);
    if (found) return found;
  }
  return null;
}

export async function handleZernioWebhook(request: Request) {
  const rawBody = await request.text();
  const webhookId = request.headers.get("webhook-id") ?? "";
  if (!webhookId) return new Response("Missing webhook id.", { status: 400 });
  const { data: credentials, error: credentialError } = await getAdminClient()
    .from("zernio_webhook_credentials")
    .select("encrypted_secret")
    .eq("webhook_id", webhookId)
    .maybeSingle();
  if (credentialError || !credentials) return new Response("Unknown webhook.", { status: 401 });
  let secret: string;
  try { secret = decryptSecret(credentials.encrypted_secret); }
  catch { return new Response("Webhook credential unavailable.", { status: 503 }); }
  if (!verifyStandardWebhook(rawBody, request.headers, secret)) return new Response("Invalid signature.", { status: 401 });

  let event: Record<string, unknown>;
  try { event = JSON.parse(rawBody) as Record<string, unknown>; }
  catch { return new Response("Invalid JSON.", { status: 400 }); }
  const eventId = String(event["id"] ?? "");
  const eventType = String(event["type"] ?? event["event"] ?? "");
  if (!eventId || !eventType) return new Response("Missing event identity.", { status: 400 });
  const externalId = findBusinessExternalId(event);
  const businessId = externalId ? externalId.slice("kaliza-business:".length) : null;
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
  return new Response(null, { status: 204 });
}
