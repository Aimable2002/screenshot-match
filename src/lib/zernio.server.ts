import { createHash, randomUUID } from "node:crypto";
import Zernio from "@zernio/node";
import { getAdminClient } from "./supabase-admin.server";

let client: Zernio | null = null;

/** Server-only client. The SDK reads ZERNIO_API_KEY from the process environment. */
export function getZernioClient() {
  if (!process.env["ZERNIO_API_KEY"]) {
    throw new Error("ZERNIO_API_KEY is not configured on the server.");
  }
  client ??= new Zernio({ v2: { timeout: 60_000, maxRetries: 3 } });
  return client;
}

export type ZernioPlatform =
  | "facebook" | "instagram" | "tiktok" | "youtube" | "linkedin" | "twitter"
  | "threads" | "pinterest" | "bluesky" | "googlebusiness" | "snapchat"
  | "telegram" | "whatsapp" | "discord" | "slack" | "metaads";

export async function ensureZernioBusinessProfile(input: {
  businessId: string;
  businessName: string;
  timezone?: string;
}) {
  const admin = getAdminClient();
  const { data: existing, error: readError } = await admin
    .from("zernio_profiles")
    .select("id,business_id,provider_profile_id,external_id")
    .eq("business_id", input.businessId)
    .maybeSingle();
  if (readError) throw new Error("Kaliza could not load the Zernio profile mapping.");
  if (existing) return existing;

  const externalId = `kaliza-business:${input.businessId}`;
  const api = getZernioClient();
  const idempotencyKey = createHash("sha256").update(externalId).digest("hex");
  const created = await api.v2.profiles.createProfile({
    headers: { "idempotency-key": idempotencyKey },
    body: {
      name: input.businessName.slice(0, 120),
      externalId,
      ...(input.timezone ? { timezone: input.timezone } : {}),
    },
  });
  if (!created.id) throw new Error("Zernio created no profile identifier.");
  const { data: saved, error: saveError } = await admin
    .from("zernio_profiles")
    .insert({
      business_id: input.businessId,
      provider_profile_id: created.id,
      external_id: externalId,
      profile_name: input.businessName.slice(0, 120),
    })
    .select("id,business_id,provider_profile_id,external_id")
    .single();
  if (saveError) {
    // A concurrent request may have won the unique business_id insert.
    const { data: concurrent } = await admin
      .from("zernio_profiles")
      .select("id,business_id,provider_profile_id,external_id")
      .eq("business_id", input.businessId)
      .maybeSingle();
    if (concurrent) return concurrent;
    throw new Error("Zernio profile was created but Kaliza could not save its mapping. Reconcile before retrying.");
  }
  return saved;
}

export async function getZernioBusinessProfile(businessId: string) {
  const { data, error } = await getAdminClient()
    .from("zernio_profiles")
    .select("id,business_id,provider_profile_id,external_id,profile_name")
    .eq("business_id", businessId)
    .maybeSingle();
  if (error) throw new Error("Zernio profile mapping could not be loaded.");
  return data;
}

export async function startZernioAccountConnection(input: {
  businessId: string;
  businessName: string;
  platform: ZernioPlatform;
  redirectUrl: string;
}) {
  const profile = await ensureZernioBusinessProfile(input);
  const started = await getZernioClient().v2.connections.createConnection({
    body: {
      platform: input.platform,
      profileId: profile.provider_profile_id,
      redirectUrl: input.redirectUrl,
    },
  });
  const { error } = await getAdminClient().from("zernio_connections").upsert({
    business_id: input.businessId,
    zernio_profile_id: profile.id,
    provider_connection_id: started.id,
    platform: input.platform,
    status: started.status ?? "awaiting_authorization",
    auth_url: started.authUrl ?? null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "provider_connection_id" });
  if (error) throw new Error("Zernio connection started but Kaliza could not save its reference.");
  return started;
}

export async function completeZernioAccountConnection(input: {
  businessId: string;
  connectionId: string;
  optionIds: string[];
}) {
  const { data: mapping, error } = await getAdminClient()
    .from("zernio_connections")
    .select("id,provider_connection_id")
    .eq("business_id", input.businessId)
    .eq("provider_connection_id", input.connectionId)
    .maybeSingle();
  if (error || !mapping) throw new Error("This Zernio connection does not belong to the selected business.");
  const result = await getZernioClient().v2.connections.completeConnection({
    path: { connectionId: input.connectionId },
    body: { optionIds: input.optionIds },
  });
  await syncZernioConnection(input.businessId, input.connectionId);
  return result;
}

export async function syncZernioConnection(businessId: string, connectionId: string) {
  const connection = await getZernioClient().v2.connections.getConnection({ path: { connectionId } });
  const admin = getAdminClient();
  const { data: profile, error: profileError } = await admin.from("zernio_profiles")
    .select("id,provider_profile_id").eq("business_id", businessId).single();
  if (profileError || !profile) throw new Error("Kaliza could not resolve the business Zernio profile.");
  const { error: updateError } = await admin.from("zernio_connections").update({
    status: connection.status,
    account_ids: connection.accountIds ?? [],
    auth_url: connection.authUrl ?? null,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId).eq("provider_connection_id", connectionId);
  if (updateError) throw new Error("Kaliza could not update the Zernio connection status.");

  if (connection.status === "connected") {
    const listed = await getZernioClient().v2.accounts.listAccounts({
      query: { profileId: profile.provider_profile_id, limit: 100 },
    });
    for (const account of listed.data ?? []) {
      const row = account as unknown as Record<string, unknown>;
      const accountId = typeof row["id"] === "string" ? row["id"] : null;
      if (!accountId) continue;
      const { error } = await admin.from("zernio_accounts").upsert({
        business_id: businessId,
        provider_profile_id: profile.provider_profile_id,
        provider_account_id: accountId,
        platform: String(row["platform"] ?? "unknown"),
        username: typeof row["username"] === "string" ? row["username"] : null,
        display_name: typeof row["name"] === "string" ? row["name"] : null,
        status: "connected",
        metadata: row,
        updated_at: new Date().toISOString(),
      }, { onConflict: "provider_account_id" });
      if (error) throw new Error("Kaliza could not save a connected Zernio account.");
    }
  }
  return connection;
}

export async function listZernioBusinessAccounts(businessId: string) {
  const profile = await getZernioBusinessProfile(businessId);
  if (!profile) return [];
  const result = await getZernioClient().v2.accounts.listAccounts({
    query: { profileId: profile.provider_profile_id, limit: 100 },
  });
  return result.data ?? [];
}

export async function publishZernioPost(input: {
  businessId: string;
  content: string;
  accountTargets: Array<{ platform: ZernioPlatform; accountId: string }>;
  scheduledFor?: string;
  timezone?: string;
  mediaItems?: Array<Record<string, unknown>>;
}) {
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("Connect a social account before publishing.");
  if (!input.accountTargets.length) throw new Error("Choose at least one connected social account.");
  const validAccounts = await listZernioBusinessAccounts(input.businessId);
  const allowed = new Map(validAccounts.map((account) => {
    const row = account as Record<string, unknown>;
    return [String(row["id"]), String(row["platform"] ?? "")] as const;
  }));
  if (input.accountTargets.some((target) => allowed.get(target.accountId) !== target.platform)) {
    throw new Error("One or more selected social accounts do not belong to this business or do not match their platform.");
  }
  const result = await getZernioClient().v2.posts.createPost({
    headers: { "idempotency-key": randomUUID() },
    body: {
      content: input.content,
      platforms: input.accountTargets,
      ...(input.scheduledFor ? { scheduledFor: input.scheduledFor } : { publishNow: true }),
      ...(input.timezone ? { timezone: input.timezone } : {}),
      ...(input.mediaItems?.length ? { mediaItems: input.mediaItems as never } : {}),
    },
  });
  if (!result.id) throw new Error("Zernio did not return a post identifier.");
  const { error } = await getAdminClient().from("zernio_posts").upsert({
    business_id: input.businessId,
    provider_post_id: result.id,
    content: input.content,
    platforms: input.accountTargets,
    status: String(result.status ?? (input.scheduledFor ? "scheduled" : "submitted")),
    scheduled_at: input.scheduledFor ?? null,
    published_at: result.publishedAt ?? null,
    metadata: result,
    updated_at: new Date().toISOString(),
  }, { onConflict: "provider_post_id" });
  if (error) throw new Error("Zernio accepted the post but Kaliza could not save its reference. Reconcile before retrying.");
  return result;
}

export async function listZernioInbox(businessId: string, limit = 50) {
  const profile = await getZernioBusinessProfile(businessId);
  if (!profile) return { data: [], pagination: null };
  const result = await getZernioClient().v2.conversations.listConversations({
    query: { profileId: profile.provider_profile_id, status: "active", limit: Math.max(1, Math.min(100, limit)) },
  });
  const admin = getAdminClient();
  for (const item of result.data ?? []) {
    const row = item as unknown as Record<string, unknown>;
    const conversationId = typeof row["id"] === "string" ? row["id"] : null;
    if (!conversationId) continue;
    const { error } = await admin.from("zernio_conversations").upsert({
      business_id: businessId,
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
    if (error) throw new Error("Kaliza could not synchronize the business inbox.");
  }
  return result;
}

/** Real outbound replies require explicit approval from the business owner at the calling layer. */
export async function sendZernioInboxReply(input: {
  businessId: string;
  conversationId: string;
  message: string;
  approved: boolean;
}) {
  if (!input.approved) throw new Error("The business owner must approve this outbound reply before it is sent.");
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const { data: conversation } = await getAdminClient().from("zernio_conversations")
    .select("provider_conversation_id")
    .eq("business_id", input.businessId)
    .eq("provider_conversation_id", input.conversationId)
    .maybeSingle();
  if (!conversation) throw new Error("This conversation has not been synchronized to this business.");
  return getZernioClient().v2.conversations.sendMessage({
    headers: { "idempotency-key": randomUUID() },
    body: { conversationId: input.conversationId, message: input.message },
  });
}

export async function listZernioPostMetrics(businessId: string, postId: string) {
  const profile = await getZernioBusinessProfile(businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const { data: post } = await getAdminClient().from("zernio_posts")
    .select("provider_post_id").eq("business_id", businessId).eq("provider_post_id", postId).maybeSingle();
  if (!post) throw new Error("The selected post does not belong to this business.");
  return getZernioClient().v2.metrics.getPostMetrics({
    query: { postId, profileId: profile.provider_profile_id },
  });
}

export async function listZernioAccountMetrics(input: {
  businessId: string; fromDate: string; toDate: string; platform?: string;
}) {
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) return { data: [], pagination: null };
  return getZernioClient().v2.metrics.getAccountMetrics({
    query: {
      profileId: profile.provider_profile_id,
      fromDate: input.fromDate,
      toDate: input.toDate,
      groupBy: "account",
      granularity: "day",
      metrics: "followers,followersGrowth,impressions,reach,likes,comments,shares,saves,clicks,views,engagement,engagementRate,postsCount",
      limit: 100,
      ...(input.platform ? { platform: input.platform as never } : {}),
    },
  });
}

export async function listZernioInboxMetrics(input: {
  businessId: string; fromDate: string; toDate: string; platform?: string;
}) {
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) return { data: [], pagination: null };
  return getZernioClient().v2.metrics.getInboxMetrics({
    query: {
      profileId: profile.provider_profile_id,
      fromDate: input.fromDate,
      toDate: input.toDate,
      granularity: "day",
      metrics: "received,sent,messages,read,failed,conversations,replied,responseTimeMedian,responseTimeP90",
      limit: 100,
      ...(input.platform ? { platform: input.platform } : {}),
    },
  });
}

export async function createZernioPausedMetaCampaign(input: {
  profileId: string;
  adAccountId: string;
  name: string;
  goal: string;
}) {
  // Quickstart deliberately creates a paused campaign without a budget or ads.
  return getZernioClient().v2.ads.createAdAccountCampaign({
    path: { adAccountId: input.adAccountId },
    body: { name: input.name, goal: input.goal },
  });
}

export async function sendZernioSms(input: {
  businessId: string;
  to: string;
  message: string;
}) {
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const [senders, numbers] = await Promise.all([
    getZernioClient().v2.sms.listSmsSenderIds({ query: { profileId: profile.provider_profile_id, limit: 100 } }),
    getZernioClient().v2.phoneNumbers.listPhoneNumbers({ query: { profileId: profile.provider_profile_id, limit: 100 } }),
  ]);
  const sender = senders.data?.[0];
  const number = numbers.data?.find((item) => item.status === "active");
  const accountId = sender?.id ?? number?.accountId ?? number?.id;
  if (!accountId) throw new Error("No active Zernio SMS sender or phone number is connected to this business.");
  return getZernioClient().v2.conversations.sendMessage({
    headers: { "idempotency-key": randomUUID() },
    body: { accountId, to: input.to, message: input.message },
  });
}

export async function sendZernioWhatsAppSandboxActivation(phone: string) {
  return getZernioClient().v2.whatsapp.startWhatsAppSandboxSession({ body: { phone } });
}

export async function listZernioWhatsAppSandboxSessions() {
  return getZernioClient().v2.whatsapp.listWhatsAppSandboxSessions();
}

export async function createZernioWebhook(input: { url: string }) {
  const admin = getAdminClient();
  const { data: existing } = await admin.from("zernio_webhook_credentials")
    .select("webhook_id,webhook_url")
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (existing) {
    if (existing.webhook_url !== input.url)
      throw new Error("A Zernio webhook is already registered with a different URL. Update the existing webhook URL in Zernio before changing Kaliza's public URL.");
    return { webhookId: existing.webhook_id, credentialsStored: true, reused: true };
  }
  const api = getZernioClient();
  const created = await api.v2.webhooks.createWebhook({
    headers: { "idempotency-key": randomUUID() },
    body: {
      name: "Kaliza production events",
      url: input.url,
      events: [
        "post.scheduled", "post.published", "post.failed", "post.partial", "post.cancelled",
        "post.pending_approval", "post.recycled", "post.platform.published", "post.platform.failed",
        "post.platform.deleted", "post.tiktok.url_resolved",
        "account.connected", "account.disconnected", "account.recovered", "account.restricted",
        "account.rate_limited", "account.permissions_changed", "account.privacy_request",
        "account.ads.initial_sync_completed", "account.ads.sync_failed", "account.ads.sync_recovered",
        "message.received", "message.sent", "message.delivered", "message.read", "message.failed",
        "message.edited", "message.deleted", "message.played", "message.held",
        "conversation.started", "conversation.control_changed",
        "comment.received", "reaction.received", "referral.received", "mention.received",
        "analytics.synced", "post.external.created", "post.external.updated", "post.external.deleted",
        "post.tracking_completed", "post.authenticity_changed",
        "campaign.created", "campaign.updated", "campaign.status_changed",
        "ad_set.created", "ad_set.updated", "ad.created", "ad.updated", "ad.review.approved",
        "ad.review.rejected", "ad.delivery_issue", "campaign.budget.depleted", "ad.video.processed",
        "ad.status_changed", "ad_account.status_changed",
        "whatsapp.template.status_updated", "whatsapp.template.category_updated",
        "whatsapp.automatic_event", "whatsapp.contact.identity_changed", "whatsapp.account.status_updated",
        "whatsapp.account.quality_updated", "whatsapp.account.health_updated", "whatsapp.account.alert_received",
        "whatsapp.account.name_status_updated", "whatsapp.number.kyc_submitted", "whatsapp.number.activated",
        "whatsapp.number.declined", "whatsapp.number.action_required", "whatsapp.number.verification_required",
        "whatsapp.number.suspended", "whatsapp.number.reactivated", "whatsapp.number.released",
        "call.received", "call.ended", "call.failed", "call.transcript_segment", "call.recording_ready",
        "call.permission_request",
        "creator_campaign.budget_exhausted", "creator_campaign.closed",
        "campaign_participant.joined", "campaign_participant.pending", "campaign_participant.approved",
        "campaign_participant.denied", "campaign_participant.suspended", "campaign_participant.removed",
        "campaign_submission.received", "campaign_submission.flagged", "campaign_submission.pending_review",
        "campaign_submission.approved", "campaign_submission.rejected",
        "campaign_draft.submitted", "campaign_draft.approved", "campaign_draft.revision_requested",
        "campaign_draft.rejected", "campaign_payout.payable", "campaign_payout.settled", "campaign_payout.failed",
        "campaign_sample.requested", "campaign_sample.approved", "campaign_sample.shipped", "campaign_sample.declined",
        "balance.charged", "balance.low", "balance.empty",
        "billing.publishing_blocked", "billing.publishing_unblocked",
      ],
    },
  });
  const credentials = await api.v2.webhooks.getWebhookCredentials({
    path: { webhookId: created.id },
  });
  if (!credentials.secret) throw new Error("Zernio did not return webhook signing credentials. Confirm this API key is a workspace owner or admin.");
  const { createCipheriv, createHash, randomBytes } = await import("node:crypto");
  const key = createHash("sha256").update(requiredEnv("KALIZA_WORKER_SECRET")).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(credentials.secret, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const { error } = await admin.from("zernio_webhook_credentials").insert({
    webhook_id: created.id,
    webhook_url: input.url,
    encrypted_secret: Buffer.concat([iv, authTag, encrypted]).toString("base64"),
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error("Zernio webhook was created but Kaliza could not securely store its signing secret.");
  return { webhookId: created.id, credentialsStored: true, reused: false };
}

export async function sendZernioSystemSms(input: { to: string; message: string }) {
  const { data: config, error } = await getAdminClient().from("platform_config")
    .select("zernio_system_sms_account_id").eq("id", true).single();
  if (error || !config?.zernio_system_sms_account_id) {
    throw new Error("Configure an active Kaliza-owned Zernio SMS sender in Admin before sending account verification messages.");
  }
  return getZernioClient().v2.conversations.sendMessage({
    headers: { "idempotency-key": randomUUID() },
    body: {
      accountId: config.zernio_system_sms_account_id,
      to: input.to,
      message: input.message,
    },
  });
}

export async function listZernioPostComments(input: {
  businessId: string; accountId: string; postId: string; limit?: number;
}) {
  const { data: account } = await getAdminClient().from("zernio_accounts")
    .select("provider_account_id").eq("business_id", input.businessId)
    .eq("provider_account_id", input.accountId).maybeSingle();
  if (!account) throw new Error("The selected social account does not belong to this business.");
  return getZernioClient().v2.comments.listPostComments({
    query: { accountId: input.accountId, postId: input.postId, limit: Math.max(1, Math.min(100, input.limit ?? 50)) },
  });
}

export async function replyToZernioComment(input: {
  businessId: string; accountId: string; commentId: string; text: string; approved: boolean;
}) {
  if (!input.approved) throw new Error("The business owner must approve this public comment reply.");
  const { data: account } = await getAdminClient().from("zernio_accounts")
    .select("provider_account_id").eq("business_id", input.businessId)
    .eq("provider_account_id", input.accountId).maybeSingle();
  if (!account) throw new Error("The selected social account does not belong to this business.");
  return getZernioClient().v2.comments.createCommentReply({
    path: { commentId: input.commentId },
    headers: { "idempotency-key": randomUUID() },
    body: { text: input.text },
  });
}

export async function privateReplyToZernioComment(input: {
  businessId: string; accountId: string; commentId: string; text: string; approved: boolean;
}) {
  if (!input.approved) throw new Error("The business owner must approve this private comment-to-DM reply.");
  const { data: account } = await getAdminClient().from("zernio_accounts")
    .select("provider_account_id,platform").eq("business_id", input.businessId)
    .eq("provider_account_id", input.accountId).maybeSingle();
  if (!account || !["facebook", "instagram"].includes(account.platform))
    throw new Error("Private comment replies are only available for this business's connected Facebook or Instagram accounts.");
  if (!input.commentId.startsWith(input.accountId + ":"))
    throw new Error("The selected comment does not belong to the chosen social account.");
  return getZernioClient().v2.comments.createCommentPrivateReply({
    path: { commentId: input.commentId },
    headers: { "idempotency-key": randomUUID() },
    body: { text: input.text },
  });
}

export async function searchZernioPhoneNumbers(input: {
  country: string; numberType?: "local" | "mobile" | "national" | "toll_free";
  areaCode?: string; locality?: string; contains?: string; sms?: boolean; limit?: number;
}) {
  return getZernioClient().v2.phoneNumbers.searchPhoneNumbers({
    query: {
      country: input.country,
      ...(input.numberType ? { numberType: input.numberType } : {}),
      ...(input.areaCode ? { areaCode: input.areaCode } : {}),
      ...(input.locality ? { locality: input.locality } : {}),
      ...(input.contains ? { contains: input.contains } : {}),
      ...(input.sms !== undefined ? { sms: input.sms } : {}),
      limit: Math.max(1, Math.min(100, input.limit ?? 20)),
    },
  });
}

export async function purchaseZernioPhoneNumber(input: {
  profileId: string; country: string; phoneNumber: string; numberType?: "local" | "mobile" | "national" | "toll_free";
  connectWhatsApp: boolean; confirmed: boolean;
}) {
  if (!input.confirmed) throw new Error("An administrator must explicitly confirm the phone-number purchase.");
  return getZernioClient().v2.phoneNumbers.purchasePhoneNumber({
    headers: { "idempotency-key": randomUUID() },
    body: {
      profileId: input.profileId,
      country: input.country,
      phoneNumber: input.phoneNumber,
      ...(input.numberType ? { numberType: input.numberType } : {}),
      connectWhatsApp: input.connectWhatsApp,
    },
  });
}

export async function startZernioPhoneCall(input: {
  businessId: string; to: string; fromNumber?: string; forwardTo?: string; greeting?: string;
  record?: boolean; transcribe?: boolean; approved: boolean; recipientConsented: boolean;
}) {
  if (!input.approved || !input.recipientConsented)
    throw new Error("An owner approval and documented recipient consent are required before placing a call.");
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const numbers = await getZernioClient().v2.phoneNumbers.listPhoneNumbers({
    query: { profileId: profile.provider_profile_id, limit: 100 },
  });
  const fromNumber = input.fromNumber
    ? (numbers.data ?? []).find((item) => item.phoneNumber === input.fromNumber)
    : (numbers.data ?? []).find((item) => item.status === "active");
  if (!fromNumber?.phoneNumber) throw new Error("The selected outbound caller ID is not an active number owned by this business.");
  return getZernioClient().v2.calls.createCall({
    headers: { "idempotency-key": randomUUID() },
    body: {
      to: input.to,
      fromNumber: fromNumber.phoneNumber,
      ...(input.forwardTo ? { forwardTo: input.forwardTo } : {}),
      ...(input.greeting ? { greeting: input.greeting } : {}),
      ...(input.record !== undefined ? { recordOverride: input.record } : {}),
      ...(input.transcribe !== undefined ? { transcribeOverride: input.transcribe } : {}),
    },
  });
}

export async function startZernioWhatsAppCall(input: {
  accountId: string; businessId: string; to: string; approved: boolean; recipientConsented: boolean;
  forwardTo?: string;
}) {
  if (!input.approved || !input.recipientConsented)
    throw new Error("An owner approval and documented recipient consent are required before placing a WhatsApp call.");
  const { data: account } = await getAdminClient().from("zernio_accounts")
    .select("provider_account_id,platform").eq("business_id", input.businessId)
    .eq("provider_account_id", input.accountId).maybeSingle();
  if (!account || account.platform !== "whatsapp") throw new Error("The selected WhatsApp account does not belong to this business.");
  return getZernioClient().v2.calls.createWhatsAppCall({
    headers: { "idempotency-key": randomUUID() },
    body: { accountId: input.accountId, to: input.to, ...(input.forwardTo ? { forwardTo: input.forwardTo } : {}) },
  });
}

export async function createZernioTrackingSite(input: {
  businessId: string; url: string; adAccounts: Array<{ accountId: string; adAccountId: string | null; destinationId?: string }>;
}) {
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const validAccounts = await listZernioBusinessAccounts(input.businessId);
  const allowed = new Set(validAccounts.map((account) => String((account as Record<string, unknown>)["id"])));
  if (input.adAccounts.some((item) => !allowed.has(item.accountId)))
    throw new Error("A tracking destination references an account that does not belong to this business.");
  const result = await getZernioClient().v2.tracking.createTrackingSite({
    headers: { "idempotency-key": randomUUID() },
    body: { profileId: profile.provider_profile_id, url: input.url, adAccounts: input.adAccounts },
  });
  const row = result as unknown as Record<string, unknown>;
  const siteId = typeof row["id"] === "string" ? row["id"] : typeof row["siteId"] === "string" ? row["siteId"] : null;
  if (!siteId) throw new Error("Zernio created a tracking site without returning its identifier.");
  const destinations = Array.isArray(row["destinations"])
    ? row["destinations"].map((item) => {
        if (!item || typeof item !== "object") return null;
        const destination = item as Record<string, unknown>;
        return typeof destination["accountId"] === "string" && typeof destination["destinationId"] === "string"
          ? { accountId: destination["accountId"], destinationId: destination["destinationId"] }
          : null;
      }).filter((value): value is { accountId: string; destinationId: string } => Boolean(value))
    : [];
  const { error } = await getAdminClient().from("zernio_tracking_sites").upsert({
    business_id: input.businessId,
    provider_site_id: siteId,
    destination_ids: destinations,
    metadata: row,
    updated_at: new Date().toISOString(),
  }, { onConflict: "provider_site_id" });
  if (error) throw new Error("Zernio created the tracking site but Kaliza could not persist its destination mapping.");
  return result;
}

export async function sendZernioConversionEvents(input: {
  businessId: string; accountId: string; destinationId?: string; events: Array<Record<string, unknown>>;
  consent: { adStorage: "GRANTED" | "DENIED"; adUserData: "GRANTED" | "DENIED"; adPersonalization: "GRANTED" | "DENIED"; analyticsStorage?: "GRANTED" | "DENIED" };
  approved: boolean;
}) {
  if (!input.approved) throw new Error("The business owner must approve conversion-event transmission.");
  if (input.consent.adUserData !== "GRANTED" || input.consent.adStorage !== "GRANTED")
    throw new Error("Conversion data cannot be transmitted without the required advertising-data consent.");
  if (!input.destinationId) throw new Error("A business-owned Zernio tracking destination is required.");
  const { data: account } = await getAdminClient().from("zernio_accounts")
    .select("provider_account_id").eq("business_id", input.businessId)
    .eq("provider_account_id", input.accountId).maybeSingle();
  if (!account) throw new Error("The conversion destination account does not belong to this business.");
  const { data: site } = await getAdminClient().from("zernio_tracking_sites")
    .select("destination_ids").eq("business_id", input.businessId)
    .contains("destination_ids", [{ accountId: input.accountId, destinationId: input.destinationId }]).maybeSingle();
  if (!site) throw new Error("The conversion destination does not belong to this business.");
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  return getZernioClient().v2.tracking.createTrackingEvents({
    headers: { "idempotency-key": randomUUID() },
    body: {
      profileId: profile.provider_profile_id,
      destinations: [{ accountId: input.accountId, destinationId: input.destinationId }],
      consent: input.consent,
      events: input.events.map((event) => ({ ...event, consent: input.consent })) as never,
    },
  });
}

export async function listZernioCreatorCampaigns(businessId: string, status?: "draft" | "active" | "paused" | "closed") {
  const profile = await getZernioBusinessProfile(businessId);
  if (!profile) return { data: [], pagination: null };
  return getZernioClient().v2.creators.listCreatorCampaigns({
    query: { profileId: profile.provider_profile_id, limit: 100, ...(status ? { status } : {}) },
  });
}

export async function createZernioCreatorCampaign(input: {
  businessId: string; name: string; brandName: string; economics: Record<string, unknown>;
  platforms?: Array<"tiktok" | "instagram" | "youtube" | "threads" | "pinterest" | "facebook" | "twitter">;
  budgetApproved: boolean;
}) {
  if (!input.budgetApproved) throw new Error("The business owner must approve the creator campaign budget.");
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  return getZernioClient().v2.creators.createCreatorCampaign({
    headers: { "idempotency-key": randomUUID() },
    body: {
      profileId: profile.provider_profile_id,
      name: input.name,
      brandName: input.brandName,
      economics: input.economics as never,
      ...(input.platforms ? { platforms: input.platforms } : {}),
    },
  });
}

export async function inviteZernioCreator(input: {
  businessId: string; campaignId: string; displayName: string; email?: string; approved: boolean;
}) {
  if (!input.approved) throw new Error("The business owner must approve this creator invitation.");
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const campaign = await getZernioClient().v2.creators.getCreatorCampaign({
    path: { campaignId: input.campaignId },
  });
  if (campaign.profileId !== profile.provider_profile_id)
    throw new Error("This creator campaign does not belong to the selected business.");
  return getZernioClient().v2.creators.inviteCreatorCampaignParticipant({
    path: { campaignId: input.campaignId },
    headers: { "idempotency-key": randomUUID() },
    body: { displayName: input.displayName, ...(input.email ? { email: input.email } : {}) },
  });
}

export async function getZernioConnectionOptions(input: { businessId: string; connectionId: string }) {
  const { data: connection, error } = await getAdminClient().from("zernio_connections")
    .select("provider_connection_id,status")
    .eq("business_id", input.businessId)
    .eq("provider_connection_id", input.connectionId)
    .maybeSingle();
  if (error || !connection) throw new Error("This connection does not belong to the selected business.");
  return getZernioClient().v2.connections.getConnection({
    path: { connectionId: input.connectionId },
  });
}

export async function ensureZernioSystemProfile() {
  const admin = getAdminClient();
  const { data: config, error } = await admin.from("platform_config")
    .select("zernio_system_profile_id").eq("id", true).single();
  if (error) throw new Error("Kaliza could not load its Zernio system profile setting.");
  if (config?.zernio_system_profile_id) return { profileId: config.zernio_system_profile_id, created: false };

  const api = getZernioClient();
  const created = await api.v2.profiles.createProfile({
    headers: { "idempotency-key": createHash("sha256").update("kaliza-system-profile").digest("hex") },
    body: { name: "Kaliza Operations", externalId: "kaliza-system" },
  });
  if (!created.id) throw new Error("Zernio did not return a system profile identifier.");
  const { error: saveError } = await admin.from("platform_config").update({
    zernio_system_profile_id: created.id,
    updated_at: new Date().toISOString(),
  }).eq("id", true);
  if (saveError) throw new Error("Zernio system profile exists but Kaliza could not save its identifier.");
  return { profileId: created.id, created: true };
}

export async function getZernioCentralMetaAdAccountId() {
  const { data, error } = await getAdminClient().from("platform_config")
    .select("zernio_system_meta_ad_account_id").eq("id", true).single();
  if (error || !data?.zernio_system_meta_ad_account_id)
    throw new Error("Configure Kaliza's central Zernio Meta ad account in Admin before boosting posts.");
  return data.zernio_system_meta_ad_account_id;
}

export async function createZernioPostBoost(input: {
  adAccountId: string; postId: string; name: string; budgetAmount: number; currency: string;
  destinationUrl: string; startDate: string; endDate: string;
  callToAction: string; countries: string[];
}) {
  return getZernioClient().v2.ads.createAdAccountBoost({
    path: { adAccountId: input.adAccountId },
    headers: { "idempotency-key": randomUUID() },
    query: { stage: "true" },
    body: {
      postId: input.postId,
      name: input.name,
      goal: "traffic",
      budgetAmount: input.budgetAmount,
      budgetType: "lifetime",
      currency: input.currency,
      linkUrl: input.destinationUrl,
      callToAction: input.callToAction,
      startDate: input.startDate,
      endDate: input.endDate,
      targeting: { countries: input.countries, placements: { publisherPlatforms: ["facebook", "instagram"] } },
    },
  });
}

export async function confirmZernioAdChange(changeId: string) {
  return getZernioClient().v2.ads.confirmAdChange({
    path: { changeId },
  });
}

export async function startZernioSystemFacebookConnection(redirectUrl: string) {
  const admin = getAdminClient();
  const { data: config, error } = await admin.from("platform_config")
    .select("zernio_system_profile_id,zernio_system_facebook_connection_id").eq("id", true).single();
  if (error || !config?.zernio_system_profile_id) throw new Error("Create the Kaliza system Zernio profile first.");
  if (config.zernio_system_facebook_connection_id) {
    const existing = await getZernioClient().v2.connections.getConnection({
      path: { connectionId: config.zernio_system_facebook_connection_id },
    });
    if (existing.status !== "failed") return existing;
  }
  const started = await getZernioClient().v2.connections.createConnection({
    headers: { "idempotency-key": createHash("sha256").update("kaliza-system-facebook:" + config.zernio_system_profile_id).digest("hex") },
    body: { platform: "facebook", profileId: config.zernio_system_profile_id, redirectUrl },
  });
  const { error: saveError } = await admin.from("platform_config").update({
    zernio_system_facebook_connection_id: started.id,
    updated_at: new Date().toISOString(),
  }).eq("id", true);
  if (saveError) throw new Error("Facebook connection started but Kaliza could not save its reference.");
  return started;
}

export async function completeZernioSystemFacebookConnection() {
  const admin = getAdminClient();
  const { data: config, error } = await admin.from("platform_config")
    .select("zernio_system_profile_id,zernio_system_facebook_connection_id")
    .eq("id", true).single();
  if (error || !config?.zernio_system_profile_id || !config.zernio_system_facebook_connection_id)
    throw new Error("Start the Kaliza Facebook connection first.");
  let connection = await getZernioClient().v2.connections.getConnection({
    path: { connectionId: config.zernio_system_facebook_connection_id },
  });
  if (connection.status === "awaiting_selection") {
    const optionIds = (connection.options ?? []).map((option) => option.id);
    if (!optionIds.length) throw new Error("Facebook returned no Pages to connect.");
    connection = await getZernioClient().v2.connections.completeConnection({
      path: { connectionId: connection.id },
      headers: { "idempotency-key": randomUUID() },
      body: { optionIds },
    });
  }
  if (connection.status !== "connected") throw new Error("Facebook connection is not complete yet.");
  const pages = await getZernioClient().v2.accounts.listAccounts({
    query: { profileId: config.zernio_system_profile_id, platform: "facebook", limit: 100 },
  });
  const firstPageId = pages.data?.[0]?.id;
  if (firstPageId) {
    await admin.from("platform_config").update({
      zernio_system_facebook_page_id: firstPageId,
      updated_at: new Date().toISOString(),
    }).eq("id", true);
  }
  return { connection, pages: pages.data ?? [] };
}

export async function connectZernioSystemMetaAds() {
  const admin = getAdminClient();
  const { data: config, error } = await admin.from("platform_config")
    .select("zernio_system_profile_id,zernio_system_facebook_connection_id")
    .eq("id", true).single();
  if (error || !config?.zernio_system_profile_id || !config.zernio_system_facebook_connection_id)
    throw new Error("Connect Facebook to the Kaliza system profile before connecting Meta Ads.");
  const facebook = await getZernioClient().v2.connections.getConnection({
    path: { connectionId: config.zernio_system_facebook_connection_id },
  });
  if (facebook.status !== "connected") throw new Error("Complete the Facebook connection before connecting Meta Ads.");
  const connected = config.zernio_system_metaads_connection_id
    ? await getZernioClient().v2.connections.getConnection({ path: { connectionId: config.zernio_system_metaads_connection_id } })
    : await getZernioClient().v2.connections.createConnection({
        headers: { "idempotency-key": createHash("sha256").update("kaliza-system-metaads:" + config.zernio_system_profile_id).digest("hex") },
        body: { platform: "metaads", profileId: config.zernio_system_profile_id },
      });
  const { error: saveError } = await admin.from("platform_config").update({
    zernio_system_metaads_connection_id: connected.id,
    updated_at: new Date().toISOString(),
  }).eq("id", true);
  if (saveError) throw new Error("Meta Ads connection started but Kaliza could not save its reference.");
  const accounts = await getZernioClient().v2.ads.listAdAccounts({
    query: { profileId: config.zernio_system_profile_id, platform: "facebook" },
  });
  return { connection: connected, adAccounts: accounts.data ?? [] };
}

export async function listZernioSystemAdAccounts() {
  const { data: config, error } = await getAdminClient().from("platform_config")
    .select("zernio_system_profile_id").eq("id", true).single();
  if (error || !config?.zernio_system_profile_id) throw new Error("Create the Kaliza system Zernio profile first.");
  const [ads, pages, phones, smsSenders] = await Promise.all([
    getZernioClient().v2.ads.listAdAccounts({ query: { profileId: config.zernio_system_profile_id, platform: "facebook" } }),
    getZernioClient().v2.accounts.listAccounts({ query: { profileId: config.zernio_system_profile_id, platform: "facebook", limit: 100 } }),
    getZernioClient().v2.phoneNumbers.listPhoneNumbers({ query: { profileId: config.zernio_system_profile_id, limit: 100 } }),
    getZernioClient().v2.sms.listSmsSenderIds({ query: { profileId: config.zernio_system_profile_id, limit: 100 } }),
  ]);
  return { adAccounts: ads.data ?? [], pages: pages.data ?? [], phoneNumbers: phones.data ?? [], smsSenders: smsSenders.data ?? [] };
}

export async function sendZernioWhatsAppTemplateMessage(input: {
  businessId: string; accountId: string; to: string; templateName: string;
  templateLanguage: string; templateParams?: string[]; approved: boolean; recipientConsented: boolean;
}) {
  if (!input.approved || !input.recipientConsented) throw new Error("The owner must approve this WhatsApp message and the recipient must have opted in.");
  const { data: account } = await getAdminClient().from("zernio_accounts")
    .select("provider_account_id,platform").eq("business_id", input.businessId)
    .eq("provider_account_id", input.accountId).maybeSingle();
  if (!account || account.platform !== "whatsapp") throw new Error("The selected WhatsApp sender does not belong to this business.");
  return getZernioClient().v2.conversations.sendMessage({
    headers: { "idempotency-key": randomUUID() },
    body: {
      accountId: input.accountId,
      to: input.to,
      template: {
        name: input.templateName,
        language: input.templateLanguage,
        ...(input.templateParams?.length ? {
          components: [{
            type: "body",
            parameters: input.templateParams.map((text) => ({ type: "text", text })),
          }],
        } : {}),
      },
    },
  });
}

export async function sendZernioMms(input: {
  businessId: string; accountId: string; to: string; message?: string;
  attachmentUrl: string; approved: boolean; recipientConsented: boolean;
}) {
  if (!input.approved || !input.recipientConsented) throw new Error("The owner must approve this MMS and the recipient must have opted in.");
  const profile = await getZernioBusinessProfile(input.businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const [senders, numbers] = await Promise.all([
    getZernioClient().v2.sms.listSmsSenderIds({ query: { profileId: profile.provider_profile_id, limit: 100 } }),
    getZernioClient().v2.phoneNumbers.listPhoneNumbers({ query: { profileId: profile.provider_profile_id, limit: 100 } }),
  ]);
  const allowed = new Set([
    ...(senders.data ?? []).map((item) => item.id),
    ...(numbers.data ?? []).map((item) => item.accountId ?? item.id),
  ].filter((value): value is string => typeof value === "string"));
  if (!allowed.has(input.accountId)) throw new Error("The selected SMS/MMS sender does not belong to this business.");
  return getZernioClient().v2.conversations.sendMessage({
    headers: { "idempotency-key": randomUUID() },
    body: {
      accountId: input.accountId,
      to: input.to,
      ...(input.message ? { message: input.message } : {}),
      attachmentUrl: input.attachmentUrl,
    },
  });
}

async function assertZernioCreatorCampaignBusiness(businessId: string, campaignId: string) {
  const profile = await getZernioBusinessProfile(businessId);
  if (!profile) throw new Error("The business Zernio profile is not configured.");
  const campaign = await getZernioClient().v2.creators.getCreatorCampaign({
    path: { campaignId },
  });
  if (campaign.profileId !== profile.provider_profile_id)
    throw new Error("This creator campaign does not belong to the selected business.");
  return campaign;
}

export async function listZernioCreatorCampaignParticipants(input: {
  businessId: string; campaignId: string; status?: "invited" | "pending" | "active" | "suspended" | "removed" | "denied";
}) {
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  return getZernioClient().v2.creators.listCreatorCampaignParticipants({
    path: { campaignId: input.campaignId },
    query: { limit: 100, ...(input.status ? { status: input.status } : {}) },
  });
}

export async function reviewZernioCreatorParticipant(input: {
  businessId: string; campaignId: string; participantId: string; approve: boolean; ownerApproved: boolean;
}) {
  if (!input.ownerApproved) throw new Error("The business owner must approve creator participation changes.");
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  const api = getZernioClient().v2.creators;
  return input.approve
    ? api.approveCreatorCampaignParticipant({ path: { campaignId: input.campaignId, participantId: input.participantId } })
    : api.denyCreatorCampaignParticipant({ path: { campaignId: input.campaignId, participantId: input.participantId } });
}

export async function listZernioCreatorCampaignSubmissions(input: {
  businessId: string; campaignId: string; status?: "received" | "tracking" | "pending_review" | "approved" | "rejected" | "expired" | "withdrawn";
}) {
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  return getZernioClient().v2.creators.listCreatorCampaignSubmissions({
    path: { campaignId: input.campaignId },
    query: { limit: 100, ...(input.status ? { status: input.status } : {}) },
  });
}

export async function reviewZernioCreatorSubmission(input: {
  businessId: string; campaignId: string; submissionId: string; approve: boolean;
  reason?: string; ownerApproved: boolean;
}) {
  if (!input.ownerApproved) throw new Error("The business owner must approve creator submission reviews.");
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  const api = getZernioClient().v2.creators;
  if (input.approve) return api.approveCreatorCampaignSubmission({
    path: { campaignId: input.campaignId, submissionId: input.submissionId },
    headers: { "idempotency-key": randomUUID() },
  });
  return api.rejectCreatorCampaignSubmission({
    path: { campaignId: input.campaignId, submissionId: input.submissionId },
    headers: { "idempotency-key": randomUUID() },
    body: { reason: input.reason ?? "Does not meet the campaign requirements." },
  });
}

export async function listZernioCreatorCampaignDrafts(input: {
  businessId: string; campaignId: string; status?: "submitted" | "approved" | "revision_requested" | "rejected";
}) {
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  return getZernioClient().v2.creators.listCreatorCampaignDrafts({
    path: { campaignId: input.campaignId },
    query: { limit: 100, ...(input.status ? { status: input.status } : {}) },
  });
}

export async function reviewZernioCreatorDraft(input: {
  businessId: string; campaignId: string; draftId: string;
  action: "approve" | "reject" | "request_revision";
  reason?: string; note?: string; ownerApproved: boolean;
}) {
  if (!input.ownerApproved) throw new Error("The business owner must approve creator draft reviews.");
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  const api = getZernioClient().v2.creators;
  if (input.action === "approve") return api.approveCreatorCampaignDraft({
    path: { campaignId: input.campaignId, draftId: input.draftId },
  });
  if (input.action === "reject") return api.rejectCreatorCampaignDraft({
    path: { campaignId: input.campaignId, draftId: input.draftId },
    body: { reason: input.reason ?? "Does not meet the campaign requirements." },
  });
  return api.requestCreatorCampaignDraftRevision({
    path: { campaignId: input.campaignId, draftId: input.draftId },
    body: { note: input.note ?? input.reason ?? "Please revise this draft." },
  });
}

export async function listZernioCreatorCampaignPayables(input: { businessId: string; campaignId: string }) {
  await assertZernioCreatorCampaignBusiness(input.businessId, input.campaignId);
  return getZernioClient().v2.payouts.listPayoutPayables({
    query: { campaignId: input.campaignId, limit: 100 },
  });
}
