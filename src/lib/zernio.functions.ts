import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";
import {
  startZernioAccountConnection,
  completeZernioAccountConnection,
  getZernioConnectionOptions,
  listZernioPostComments,
  replyToZernioComment,
  createZernioTrackingSite,
  sendZernioConversionEvents,
  startZernioPhoneCall,
  startZernioWhatsAppCall,
  listZernioCreatorCampaigns,
  createZernioCreatorCampaign,
  inviteZernioCreator,
  sendZernioWhatsAppTemplateMessage,
  sendZernioMms,
  listZernioCreatorCampaignParticipants,
  reviewZernioCreatorParticipant,
  listZernioCreatorCampaignSubmissions,
  reviewZernioCreatorSubmission,
  listZernioCreatorCampaignDrafts,
  reviewZernioCreatorDraft,
  listZernioCreatorCampaignPayables,
  listZernioBusinessAccounts,
  publishZernioPost,
  listZernioInbox,
  sendZernioInboxReply,
  listZernioPostMetrics,
  listZernioAccountMetrics,
  listZernioInboxMetrics,
  privateReplyToZernioComment,
  sendZernioSms,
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
    mediaItems: z.array(z.object({
      type: z.enum(["image","video","gif","document"]).optional(),
      url: z.string().url().optional(),
      filename: z.string().max(255).optional(),
      size: z.number().int().positive().optional(),
      mimeType: z.string().max(100).optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      title: z.string().max(255).optional(),
      altText: z.string().max(500).optional(),
      duration: z.number().positive().optional(),
      thumbnail: z.string().url().optional(),
    }).refine((item) => Boolean(item.url), "Each media item needs a publicly accessible URL.")).max(10).optional(),
    ownerApproved: z.literal(true),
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

export const getBusinessAccountMetrics = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    platform: z.enum(["facebook","instagram","tiktok","youtube","linkedin","twitter","threads","pinterest","bluesky","googlebusiness","snapchat","whatsapp","discord","slack"]).optional(),
  }).refine((value) => value.fromDate <= value.toDate, {
    message: "The start date must be on or before the end date.",
    path: ["fromDate"],
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioAccountMetrics({
      businessId: data.businessId, fromDate: data.fromDate, toDate: data.toDate, platform: data.platform,
    });
  });

export const getBusinessInboxMetrics = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    platform: z.enum(["facebook","instagram","twitter","bluesky","reddit","telegram","whatsapp","sms","slack","tiktok"]).optional(),
  }).refine((value) => value.fromDate <= value.toDate, {
    message: "The start date must be on or before the end date.",
    path: ["fromDate"],
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioInboxMetrics({
      businessId: data.businessId, fromDate: data.fromDate, toDate: data.toDate, platform: data.platform,
    });
  });


export const listBusinessPostComments = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8), postId: z.string().min(1), limit: z.number().int().min(1).max(100).optional(),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioPostComments(data);
  });

export const replyToBusinessPostComment = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8), commentId: z.string().min(1).max(1000),
    text: z.string().trim().min(1).max(4000), ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return replyToZernioComment({
      businessId: data.businessId, accountId: data.accountId,
      commentId: data.commentId, text: data.text, approved: data.ownerApproved,
    });
  });

export const privateReplyToBusinessPostComment = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8), commentId: z.string().min(1).max(1000),
    text: z.string().trim().min(1).max(1000), ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return privateReplyToZernioComment({
      businessId: data.businessId, accountId: data.accountId,
      commentId: data.commentId, text: data.text, approved: data.ownerApproved,
    });
  });

export const createBusinessTrackingSite = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    url: z.string().url().refine((v) => v.startsWith("https://")),
    adAccounts: z.array(z.object({
      accountId: z.string().min(8), adAccountId: z.string().nullable(), destinationId: z.string().optional(),
    })).max(10).default([]),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return createZernioTrackingSite(data);
  });

export const sendBusinessConversionEvents = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8), destinationId: z.string().optional(),
    ownerApproved: z.literal(true),
    consent: z.object({
      adStorage: z.enum(["GRANTED", "DENIED"]),
      adUserData: z.enum(["GRANTED", "DENIED"]),
      adPersonalization: z.enum(["GRANTED", "DENIED"]),
      analyticsStorage: z.enum(["GRANTED", "DENIED"]).optional(),
    }),
    events: z.array(z.object({
      eventName: z.string().min(1).max(100),
      eventTime: z.number().int().positive(),
      eventId: z.string().min(1).max(200),
      user: z.record(z.string(), z.unknown()),
    })).min(1).max(100),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return sendZernioConversionEvents({
      businessId: data.businessId, accountId: data.accountId, destinationId: data.destinationId,
      events: data.events, consent: data.consent, approved: data.ownerApproved,
    });
  });

export const startBusinessPhoneCall = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    fromNumber: z.string().regex(/^\+[1-9]\d{7,14}$/).optional(),
    forwardTo: z.string().max(500).optional(),
    greeting: z.string().max(1000).optional(),
    ownerApproved: z.literal(true), recipientConsented: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return startZernioPhoneCall({
      businessId: data.businessId, to: data.to, fromNumber: data.fromNumber, forwardTo: data.forwardTo,
      greeting: data.greeting, approved: data.ownerApproved, recipientConsented: data.recipientConsented,
    });
  });

export const startBusinessWhatsAppCall = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8), to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    forwardTo: z.string().max(500).optional(),
    ownerApproved: z.literal(true), recipientConsented: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return startZernioWhatsAppCall({
      businessId: data.businessId, accountId: data.accountId, to: data.to,
      forwardTo: data.forwardTo, approved: data.ownerApproved, recipientConsented: data.recipientConsented,
    });
  });

export const listBusinessCreatorCampaigns = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    status: z.enum(["draft", "active", "paused", "closed"]).optional(),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioCreatorCampaigns(data.businessId, data.status);
  });

export const createBusinessCreatorCampaign = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    name: z.string().trim().min(3).max(120), brandName: z.string().trim().min(2).max(120),
    economics: z.record(z.string(), z.unknown()),
    platforms: z.array(z.enum(["tiktok","instagram","youtube","threads","pinterest","facebook","twitter"])).min(1).max(7),
    budgetApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    if (process.env["KALIZA_CREATOR_CAMPAIGNS_ENABLED"] !== "true")
      throw new Error("Creator campaign execution is not enabled for Kaliza yet.");
    return createZernioCreatorCampaign({
      businessId: data.businessId, name: data.name, brandName: data.brandName,
      economics: data.economics, platforms: data.platforms, budgetApproved: data.budgetApproved,
    });
  });

export const inviteBusinessCreator = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8), displayName: z.string().trim().min(2).max(120),
    email: z.string().email().optional(), ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return inviteZernioCreator({
      businessId: data.businessId, campaignId: data.campaignId,
      displayName: data.displayName, email: data.email, approved: data.ownerApproved,
    });
  });

export const sendBusinessWhatsAppTemplate = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8),
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    templateName: z.string().min(1).max(200),
    templateLanguage: z.string().min(2).max(20),
    templateParams: z.array(z.string().max(1000)).max(50).optional(),
    ownerApproved: z.literal(true),
    recipientConsented: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return sendZernioWhatsAppTemplateMessage({
      businessId: data.businessId, accountId: data.accountId, to: data.to,
      templateName: data.templateName, templateLanguage: data.templateLanguage,
      templateParams: data.templateParams, approved: data.ownerApproved, recipientConsented: data.recipientConsented,
    });
  });

export const sendBusinessMms = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    accountId: z.string().min(8),
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    message: z.string().max(1500).optional(),
    attachmentUrl: z.string().url().refine((v) => v.startsWith("https://")),
    ownerApproved: z.literal(true),
    recipientConsented: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return sendZernioMms({
      businessId: data.businessId, accountId: data.accountId, to: data.to,
      message: data.message, attachmentUrl: data.attachmentUrl, approved: data.ownerApproved, recipientConsented: data.recipientConsented,
    });
  });


export const sendBusinessSms = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    message: z.string().trim().min(1).max(1500),
    ownerApproved: z.literal(true),
    recipientConsented: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return sendZernioSms({ businessId: data.businessId, to: data.to, message: data.message });
  });

export const listBusinessCreatorParticipants = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8),
    status: z.enum(["invited","pending","active","suspended","removed","denied"]).optional(),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioCreatorCampaignParticipants(data);
  });

export const reviewBusinessCreatorParticipant = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8), participantId: z.string().min(8),
    action: z.enum(["approve","deny"]), ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    if (process.env["KALIZA_CREATOR_CAMPAIGNS_ENABLED"] !== "true") throw new Error("Creator campaign operations are disabled.");
    return reviewZernioCreatorParticipant({
      businessId: data.businessId, campaignId: data.campaignId, participantId: data.participantId,
      approve: data.action === "approve", ownerApproved: data.ownerApproved,
    });
  });

export const listBusinessCreatorSubmissions = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8),
    status: z.enum(["received","tracking","pending_review","approved","rejected","expired","withdrawn"]).optional(),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioCreatorCampaignSubmissions(data);
  });

export const reviewBusinessCreatorSubmission = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8), submissionId: z.string().min(8),
    action: z.enum(["approve","reject"]), reason: z.string().max(1000).optional(),
    ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    if (process.env["KALIZA_CREATOR_CAMPAIGNS_ENABLED"] !== "true") throw new Error("Creator campaign operations are disabled.");
    return reviewZernioCreatorSubmission({
      businessId: data.businessId, campaignId: data.campaignId, submissionId: data.submissionId,
      approve: data.action === "approve", reason: data.reason, ownerApproved: data.ownerApproved,
    });
  });

export const listBusinessCreatorDrafts = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8),
    status: z.enum(["submitted","approved","revision_requested","rejected"]).optional(),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioCreatorCampaignDrafts(data);
  });

export const reviewBusinessCreatorDraft = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({
    campaignId: z.string().min(8), draftId: z.string().min(8),
    action: z.enum(["approve","reject","request_revision"]),
    reason: z.string().max(1000).optional(), note: z.string().max(1000).optional(),
    ownerApproved: z.literal(true),
  }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    if (process.env["KALIZA_CREATOR_CAMPAIGNS_ENABLED"] !== "true") throw new Error("Creator campaign operations are disabled.");
    return reviewZernioCreatorDraft({
      businessId: data.businessId, campaignId: data.campaignId, draftId: data.draftId,
      action: data.action, reason: data.reason, note: data.note, ownerApproved: data.ownerApproved,
    });
  });

export const listBusinessCreatorPayables = createServerFn({ method: "POST" })
  .inputValidator((value) => auth.extend({ campaignId: z.string().min(8) }).parse(value))
  .handler(async ({ data }) => {
    await resolveBusiness(data.accessToken, data.businessId);
    return listZernioCreatorCampaignPayables(data);
  });
