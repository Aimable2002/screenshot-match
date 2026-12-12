import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import {
  startZernioAccountConnection,
  completeZernioAccountConnection,
  getZernioConnectionOptions,
  listZernioBusinessAccounts,
  publishZernioPost,
  listZernioInbox,
  sendZernioInboxReply,
  listZernioPostMetrics,
} from "./zernio.server";

const auth = z.object({ accessToken: z.string().min(20), businessId: z.string().uuid() });

async function resolveBusiness(accessToken: string, businessId: string) {
  const client = createClient(requiredEnv("KALIZA_SUPABASE_URL"), requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await client.auth.getUser(accessToken);
  if (authError || !authData.user) throw new Error("Your session has expired.");
  const { data: business, error } = await getAdminClient().from("businesses")
    .select("id,name,owner_id").eq("id", businessId).eq("owner_id", authData.user.id).maybeSingle();
  if (error || !business) throw new Error("Business access denied.");
  return business;
}

export const startZernioConnection = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    platform: z.enum(["facebook","instagram","tiktok","youtube","linkedin","twitter","threads","pinterest","bluesky","googlebusiness","snapchat","telegram","whatsapp","discord","slack"]),
  }).parse(value))
  .handler(async ({ data }) => {
    const business = await resolveBusiness(data.accessToken, data.businessId);
    const base = (process.env["KALIZA_APP_URL"] ?? process.env["URL"] ?? "").replace(/\/+$/, "");
    if (!base) throw new Error("KALIZA_APP_URL must be configured before connecting social accounts.");
    return startZernioAccountConnection({
      businessId: business.id,
      businessName: business.name,
      platform: data.platform,
      redirectUrl: base + "/settings?zernio=connected",
    });
  });

export const getZernioConnection = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({ connectionId: z.string().min(8) }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return getZernioConnectionOptions({ businessId: data.businessId, connectionId: data.connectionId });
  });

export const completeZernioConnection = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    connectionId: z.string().min(8),
    optionIds: z.array(z.string().min(1)).min(1).max(50),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return completeZernioAccountConnection({
      businessId: data.businessId,
      connectionId: data.connectionId,
      optionIds: data.optionIds,
    });
  });

export const listZernioAccounts = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioBusinessAccounts(data.businessId);
  });

export const publishSocialPost = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    content: z.string().trim().min(1).max(5000),
    accountTargets: z.array(z.object({
      platform: z.enum(["facebook","instagram","tiktok","youtube","linkedin","twitter","threads","pinterest","bluesky","googlebusiness","snapchat","telegram","whatsapp","discord","slack"]),
      accountId: z.string().min(8),
    })).min(1).max(20),
    scheduledFor: z.string().datetime({ offset: true }).optional(),
    timezone: z.string().max(80).optional(),
    mediaItems: z.array(z.record(z.string(), z.unknown())).max(10).optional(),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return publishZernioPost(data);
  });

export const listBusinessInbox = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({ limit: z.number().int().min(1).max(100).default(50) }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioInbox(data.businessId, data.limit);
  });

export const replyToBusinessConversation = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    conversationId: z.string().min(8),
    message: z.string().trim().min(1).max(4000),
    ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return sendZernioInboxReply({
      businessId: data.businessId,
      conversationId: data.conversationId,
      message: data.message,
      approved: data.ownerApproved,
    });
  });

export const getBusinessPostMetrics = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({ postId: z.string().min(8) }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioPostMetrics(data.businessId, data.postId);
  });
