import { createDecipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";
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
  const encodedKey = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = Buffer.from(encodedKey, "base64");
  if (!key.length) return false;
  const expected = createHmac("sha256", key).update(id + "." + timestamp + "." + rawBody).digest();
  return signatures.split(" ").some((entry) => {
    const [version, value] = entry.split(",", 2);
    if (version !== "v1" || !value) return false;
    const supplied = Buffer.from(value, "base64");
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  });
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
  const admin = getAdminClient();
  const { data: credentials, error: credentialError } = await admin.from("zernio_webhook_credentials")
    .select("encrypted_secret").eq("webhook_id", webhookId).maybeSingle();
  if (credentialError || !credentials) return new Response("Webhook credential unavailable.", { status: 503 });
  let secret: string;
  try { secret = decryptSecret(credentials.encrypted_secret); }
  catch { return new Response("Webhook credential unavailable.", { status: 503 }); }
  if (!verifyStandardWebhook(rawBody, request.headers, secret)) return new Response("Invalid signature.", { status: 401 });

  let event: Record<string, unknown>;
  try { event = JSON.parse(rawBody) as Record<string, unknown>; }
  catch { return new Response("Invalid JSON.", { status: 400 }); }
  const eventId = String(event["id"] ?? "");
  const eventType = String(event["type"] ?? "");
  if (!eventId || !eventType) return new Response("Missing event identity.", { status: 400 });

  const externalId = findBusinessExternalId(event);
  const profileId = findNestedString(event, "profileId");
  let businessId = externalId?.startsWith("kaliza-business:")
    ? externalId.slice("kaliza-business:".length)
    : null;
  if (!businessId && profileId) {
    const { data: profile } = await admin.from("zernio_profiles")
      .select("business_id").eq("provider_profile_id", profileId).maybeSingle();
    businessId = profile?.business_id ?? null;
  }

  const { error } = await admin.from("zernio_webhook_events").upsert({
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
/** Durable webhook worker. The HTTP handler only verifies and stores events. */
export async function processZernioWebhookEvents(limit = 20) {
  const { getZernioClient } = await import("./zernio.server");
  const admin = getAdminClient();
  const { data: events, error } = await admin.from("zernio_webhook_events")
    .select("id,provider_event_id,event_type,business_id,payload")
    .eq("processing_status", "received")
    .order("received_at", { ascending: true })
    .limit(Math.max(1, Math.min(100, limit)));
  if (error) throw new Error("Zernio webhook queue could not be loaded.");
  let processed = 0;
  let failed = 0;
  for (const event of events ?? []) {
    const { data: claimed } = await admin.from("zernio_webhook_events")
      .update({ processing_status: "processing" })
      .eq("id", event.id).eq("processing_status", "received")
      .select("id").maybeSingle();
    if (!claimed) continue;
    try {
      if (event.business_id && ["post.published", "post.failed", "post.partial"].includes(event.event_type)) {
        const payload = event.payload as Record<string, unknown>;
        const postId = findNestedString(payload, "postId") ?? findNestedString(payload, "zernioPostId");
        if (postId) {
          const nextStatus = event.event_type === "post.published" ? "published"
            : event.event_type === "post.failed" ? "failed" : "partially_published";
          const { error: postError } = await admin.from("zernio_posts").update({
            status: nextStatus,
            ...(nextStatus === "published" ? { published_at: new Date().toISOString() } : {}),
            metadata: payload,
            updated_at: new Date().toISOString(),
          }).eq("business_id", event.business_id).eq("provider_post_id", postId);
          if (postError) throw postError;
        }
      }
      if (event.business_id && event.event_type === "campaign.status_changed") {
        const payload = event.payload as Record<string, unknown>;
        const campaignId = findNestedString(payload, "campaignId");
        const providerStatus = findNestedString(payload, "status");
        if (campaignId && providerStatus) {
          const nextStatus = providerStatus.toLowerCase() === "active" ? "active"
            : providerStatus.toLowerCase() === "paused" ? "paused" : null;
          if (nextStatus) {
            const { error: campaignError } = await admin.from("campaigns").update({
              status: nextStatus, updated_at: new Date().toISOString(),
            }).eq("business_id", event.business_id).eq("provider_campaign_id", campaignId);
            if (campaignError) throw campaignError;
          }
        }
      }
      if (event.business_id) {
        const { data: profile, error: profileError } = await admin.from("zernio_profiles")
          .select("provider_profile_id").eq("business_id", event.business_id).maybeSingle();
        if (profileError) throw profileError;
        if (profile) {
          const api = getZernioClient();
          const accounts = await api.v2.accounts.listAccounts({
            query: { profileId: profile.provider_profile_id, limit: 100 },
          });
          for (const account of accounts.data ?? []) {
            const row = account as unknown as Record<string, unknown>;
            const accountId = typeof row["id"] === "string" ? row["id"] : null;
            if (!accountId) continue;
            const { error: accountError } = await admin.from("zernio_accounts").upsert({
              business_id: event.business_id,
              provider_profile_id: profile.provider_profile_id,
              provider_account_id: accountId,
              platform: String(row["platform"] ?? "unknown"),
              username: typeof row["username"] === "string" ? row["username"] : null,
              display_name: typeof row["name"] === "string" ? row["name"] : null,
              status: "connected",
              metadata: row,
              updated_at: new Date().toISOString(),
            }, { onConflict: "provider_account_id" });
            if (accountError) throw accountError;
          }

          if (["message.received", "message.sent", "message.delivered", "message.read", "conversation.started"].includes(event.event_type)) {
            const conversations = await api.v2.conversations.listConversations({
              query: { profileId: profile.provider_profile_id, status: "active", limit: 100 },
            });
            for (const item of conversations.data ?? []) {
              const row = item as unknown as Record<string, unknown>;
              const conversationId = typeof row["id"] === "string" ? row["id"] : null;
              if (!conversationId) continue;
              const { error: conversationError } = await admin.from("zernio_conversations").upsert({
                business_id: event.business_id,
                provider_conversation_id: conversationId,
                provider_account_id: typeof row["accountId"] === "string" ? row["accountId"] : null,
                platform: String(row["platform"] ?? "unknown"),
                participant_name: typeof row["participantName"] === "string" ? row["participantName"] : null,
                last_message: typeof row["lastMessage"] === "string" ? row["lastMessage"] : null,
                last_message_at: typeof row["lastMessageAt"] === "string" ? row["lastMessageAt"] : null,
                status: String(row["status"] ?? "active"),
                metadata: row,
                updated_at: new Date().toISOString(),
              }, { onConflict: "provider_conversation_id" });
              if (conversationError) throw conversationError;
            }
          }
        }
      }
      await admin.from("zernio_webhook_events").update({
        processing_status: "processed",
        processed_at: new Date().toISOString(),
        error_message: null,
      }).eq("id", event.id);
      processed++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Zernio webhook processing failed.";
      await admin.from("zernio_webhook_events").update({
        processing_status: "failed",
        error_message: message.slice(0, 1000),
      }).eq("id", event.id);
      failed++;
      console.error("Zernio webhook event processing failed", event.provider_event_id, message);
    }
  }
  return { processed, failed };
}

/** Reconcile staged boosts and asynchronous Zernio ad jobs without repeating provider writes. */
export async function reconcileZernioPostBoosts(limit = 30) {
  const { getZernioClient } = await import("./zernio.server");
  const { notifyKalizaUser } = await import("./notifications.server");
  const admin = getAdminClient();
  const { data: campaigns, error } = await admin.from("campaigns")
    .select("id,business_id,provider_data,status")
    .eq("status", "pending_approval")
    .contains("provider_data", { operation: "zernio_post_boost" })
    .limit(Math.max(1, Math.min(100, limit)));
  if (error) throw new Error("Zernio staged boost queue could not be loaded.");
  let activated = 0;
  let failed = 0;
  for (const campaign of campaigns ?? []) {
    const providerData = campaign.provider_data as Record<string, unknown>;
    const changeId = typeof providerData["stagedChangeId"] === "string" ? providerData["stagedChangeId"] : null;
    if (!changeId) continue;
    try {
      const change = await getZernioClient().v2.ads.getAdChange({ path: { changeId } });
      let status = change.status;
      let result = change.result && typeof change.result === "object" ? change.result as Record<string, unknown> : {};
      if (status === "confirmed" && change.job?.id) {
        const job = await getZernioClient().v2.jobs.getJob({ path: { jobId: change.job.id } });
        if (job.status === "failed") status = "failed";
        else if (job.status === "succeeded" && job.result && typeof job.result === "object") result = job.result as Record<string, unknown>;
        else continue;
      }
      const { data: business } = await admin.from("businesses")
        .select("owner_id").eq("id", campaign.business_id).maybeSingle();
      if (status === "confirmed" && typeof result["campaignId"] === "string") {
        const providerCampaignId = result["campaignId"];
        const { error: updateError } = await admin.from("campaigns").update({
          provider_campaign_id: providerCampaignId,
          status: "active",
          pause_reason: null,
          provider_data: { ...providerData, providerCampaignId, reconciliationStatus: "confirmed", providerResult: result },
          updated_at: new Date().toISOString(),
        }).eq("id", campaign.id);
        if (updateError) throw updateError;
        await admin.from("businesses").update({ marketing_status: "active" }).eq("id", campaign.business_id);
        if (business?.owner_id) await notifyKalizaUser({
          admin, userId: business.owner_id, businessId: campaign.business_id, category: "campaign",
          title: "Post boost is live", body: "Zernio confirmed the staged post boost. Kaliza will monitor its delivery and performance.",
          idempotencyKey: `campaign:${campaign.id}:boost-reconciled`,
        });
        activated++;
      } else if (status === "failed" || status === "expired") {
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id, p_reason: "Zernio staged post boost was not applied",
        });
        if (releaseError) throw releaseError;
        await admin.from("campaigns").update({
          status: "failed", pause_reason: "provider_creation_failed",
          provider_data: { ...providerData, reconciliationStatus: status, providerChange: change },
          updated_at: new Date().toISOString(),
        }).eq("id", campaign.id);
        if (business?.owner_id) await notifyKalizaUser({
          admin, userId: business.owner_id, businessId: campaign.business_id, category: "campaign",
          title: "Post boost could not launch", body: "Zernio did not apply the staged boost. Kaliza released the reserved advertising allocation.",
          idempotencyKey: `campaign:${campaign.id}:boost-failed`,
        });
        failed++;
      }
    } catch (error) {
      console.error("Zernio staged boost reconciliation failed", campaign.id, error);
    }
  }
  return { activated, failed };
}
