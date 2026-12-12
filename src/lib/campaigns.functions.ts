import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requireAdmin } from "./admin.functions";
import {
  centralMetaAccountId,
  centralMetaPageId,
  isZernioOutcomeUnknown,
  runMetaTool,
  ZernioRunError,
} from "./zernio-meta.server";
import { requiredEnv } from "./provider-http.server";
import { getZernioCentralMetaAdAccountId, createZernioPostBoost, confirmZernioAdChange } from "./zernio.server";
import { notifyKalizaUser, notifyLowAdvertisingBalance } from "./notifications.server";


const authSchema = z.object({ accessToken: z.string().min(20), businessId: z.string().uuid() });
const createSchema = authSchema
  .extend({
    requestId: z.string().uuid(),
    name: z.string().trim().min(3).max(120),
    budgetMinor: z.number().int().positive(),
    destinationUrl: z
      .string()
      .url()
      .refine((v) => v.startsWith("https://"), "Use a secure HTTPS destination URL."),
    imageUrl: z
      .string()
      .url()
      .refine((v) => v.startsWith("https://"), "Use a publicly accessible HTTPS image URL."),
    headline: z.string().trim().min(3).max(40),
    primaryText: z.string().trim().min(5).max(4096),
    callToAction: z
      .enum([
        "LEARN_MORE",
        "SHOP_NOW",
        "SIGN_UP",
        "BOOK_NOW",
        "CONTACT_US",
        "GET_QUOTE",
        "ORDER_NOW",
        "BUY_NOW",
      ])
      .default("LEARN_MORE"),
    specialAdCategory: z
      .enum([
        "NONE",
        "EMPLOYMENT",
        "FINANCIAL_PRODUCTS_SERVICES",
        "HOUSING",
        "ISSUES_ELECTIONS_POLITICS",
        "ONLINE_GAMBLING_AND_GAMING",
      ])
      .default("NONE"),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    ageMin: z.number().int().min(18).max(65).default(18),
    ageMax: z.number().int().min(18).max(65).default(65),
  })
  .refine((v) => v.ageMax >= v.ageMin, {
    message: "Maximum age must be greater than or equal to minimum age.",
    path: ["ageMax"],
  });

export type TrafficCampaignInput = z.infer<typeof createSchema>;

async function resolveUser(token: string) {
  const client = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  return data.user;
}
function resourceField(value: unknown, key: string, depth = 0): unknown {
  if (!value || typeof value !== "object" || depth > 4) return undefined;
  const record = value as Record<string, unknown>;
  if (record[key] !== undefined && record[key] !== null) return record[key];
  for (const nestedKey of [
    "resource",
    "data",
    "result",
    "campaign",
    "adSet",
    "ad_set",
    "ad",
    "creative",
    "account",
  ]) {
    const nested = record[nestedKey];
    const found = resourceField(nested, key, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}
function resourceId(value: unknown) {
  const id = resourceField(value, "id");
  return typeof id === "string" && id.length > 0 ? id : null;
}

function findNamedCampaign(
  value: unknown,
  name: string,
  depth = 0,
): Record<string, unknown> | null {
  if (depth > 7 || !value) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNamedCampaign(item, name, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (String(record["name"] ?? "") === name && resourceId(record)) return record;
  for (const key of ["data", "campaigns", "resource", "result", "items"]) {
    const found = findNamedCampaign(record[key], name, depth + 1);
    if (found) return found;
  }
  return null;
}

export const listBusinessCampaigns = createServerFn({ method: "POST" })
  .inputValidator((v) => authSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    const { data: campaigns, error } = await admin
      .from("campaigns")
      .select(
        "*,campaign_performance(date,impressions,reach,clicks,spend_minor,results,result_type,frequency,cpc_minor,cost_per_result_minor)",
      )
      .eq("business_id", data.businessId)
      .order("created_at", { ascending: false });
    if (error) throw new Error("Campaigns could not be loaded.");
    return campaigns ?? [];
  });

export async function executeMetaTrafficCampaign(
  admin: ReturnType<typeof getAdminClient>,
  user: { id: string },
  data: TrafficCampaignInput,
) {
  if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
    throw new Error("Meta campaign execution is disabled.");
  const [{ data: business }, { data: config }] = await Promise.all([
    admin
      .from("businesses")
      .select("id,marketing_status")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle(),
    admin
      .from("platform_config")
      .select(
        "currency,currency_precision,meta_currency_minor_unit_factor,min_active_balance_minor,meta_execution_enabled,campaign_default_duration_days",
      )
      .eq("id", true)
      .single(),
  ]);
  if (!business) throw new Error("Business access denied.");
  if (!config?.meta_execution_enabled)
    throw new Error("Meta execution is disabled by an administrator.");
  if (["withdrawal_pending", "provider_pause_pending", "low_balance"].includes(business.marketing_status))
    throw new Error(
      "Marketing is blocked until the pending pause, withdrawal or low-balance condition is resolved.",
    );
  if (data.specialAdCategory !== "NONE")
    throw new Error(
      "This special-ad category requires its dedicated Meta compliance workflow. The standard traffic builder cannot safely launch it.",
    );

  const accountId = centralMetaAccountId();
  const pageId = centralMetaPageId();
  const durationDays = Number(config.campaign_default_duration_days);
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 90)
    throw new Error("Campaign duration policy is invalid.");
  const accountResult = await runMetaTool("meta_ads_get_account", { accountId });
  const accountOuter = accountResult as Record<string, unknown>;
  const account = (
    accountOuter["resource"] && typeof accountOuter["resource"] === "object"
      ? accountOuter["resource"]
      : accountOuter
  ) as Record<string, unknown>;
  const accountCurrency = String(account["currency"] ?? "");
  if (!accountCurrency || accountCurrency !== config.currency)
    throw new Error(
      "The central Meta ad account currency could not be verified as matching the Kaliza advertising wallet currency.",
    );
  const accountStatus = account["account_status"];
  if (accountStatus !== undefined && accountStatus !== 1 && accountStatus !== "ACTIVE")
    throw new Error("The central Meta ad account is not active.");
  const metaBudgetMinorUnits = Math.round(
    (data.budgetMinor / Math.pow(10, Number(config.currency_precision))) *
      Number(config.meta_currency_minor_unit_factor),
  );
  if (!Number.isSafeInteger(metaBudgetMinorUnits) || metaBudgetMinorUnits <= 0)
    throw new Error("Campaign budget cannot be represented in Meta's currency units.");

  const { data: reservation, error: reserveError } = await admin.rpc(
    "kaliza_reserve_campaign_budget",
    {
      p_business_id: data.businessId,
      p_user_id: user.id,
      p_request_id: data.requestId,
      p_name: data.name,
      p_objective: "OUTCOME_TRAFFIC",
      p_budget_minor: data.budgetMinor,
    },
  );
  if (reserveError || !reservation || typeof reservation !== "object")
    throw new Error(reserveError?.message ?? "Campaign budget could not be reserved.");
  const reservationData = reservation as {
    campaign_id?: string;
    existing?: boolean;
    status?: string;
  };
  if (!reservationData.campaign_id)
    throw new Error("Campaign reservation returned an invalid reference.");
  const campaignId = reservationData.campaign_id;
  if (reservationData.existing) {
    const { data: existing } = await admin
      .from("campaigns")
      .select("status,provider_campaign_id,provider_data")
      .eq("id", campaignId)
      .single();
    if (existing?.status === "active") {
      const providerData = existing.provider_data as Record<string, unknown> | null;
      return {
        ok: true as const,
        campaignId,
        providerCampaignId: existing.provider_campaign_id,
        adSetId: typeof providerData?.["adSetId"] === "string" ? providerData["adSetId"] : null,
        adId: typeof providerData?.["adId"] === "string" ? providerData["adId"] : null,
        status: "active",
      };
    }
    throw new Error(
      "This campaign request is already being processed or needs reconciliation. Refresh the campaign list before retrying.",
    );
  }

  const providerCampaignName = data.name + " [KZ-" + campaignId.slice(0, 8) + "]";
  const created: {
    campaignId: string | undefined;
    adSetId: string | undefined;
    creativeId: string | undefined;
    adId: string | undefined;
    providerCampaignName: string;
  } = {
    campaignId: undefined,
    adSetId: undefined,
    creativeId: undefined,
    adId: undefined,
    providerCampaignName,
  };
  const startedAt = new Date(Date.now() + 60_000);
  const endsAt = new Date(startedAt.getTime() + durationDays * 24 * 60 * 60 * 1000);
  try {
    const campaignOutput = await runMetaTool(
      "meta_ads_create_campaign",
      {
        accountId,
        name: providerCampaignName,
        objective: "OUTCOME_TRAFFIC",
        buyingType: "AUCTION",
        specialAdCategories: ["NONE"],
        lifetimeBudgetMinorUnits: String(metaBudgetMinorUnits),
        status: "PAUSED",
      },
      `campaign:${campaignId}:create-campaign`,
    );
    created.campaignId = resourceId(campaignOutput) ?? undefined;
    if (!created.campaignId)
      throw new ZernioRunError(
        "outcome_unknown",
        "Meta accepted the campaign creation request but did not return its ID. The reservation remains held for reconciliation.",
      );
    const { error: persistCampaignError } = await admin
      .from("campaigns")
      .update({
        provider_campaign_id: created.campaignId,
        provider_data: created,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaignId);
    if (persistCampaignError)
      throw new Error("Meta created the campaign but Kaliza could not persist its ID.");

    const adSetOutput = await runMetaTool(
      "meta_ads_create_ad_set",
      {
        accountId,
        campaignId: created.campaignId,
        name: `${data.name} audience`,
        billingEvent: "IMPRESSIONS",
        optimizationGoal: "LINK_CLICKS",
        targeting: {
          geo_locations: { countries: [data.countryCode] },
          age_min: data.ageMin,
          age_max: data.ageMax,
          publisher_platforms: ["facebook", "instagram"],
          targeting_automation: { advantage_audience: 0 },
        },
        destinationType: "WEBSITE",
        bidStrategy: "LOWEST_COST_WITHOUT_CAP",
        startsAt: startedAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
      `campaign:${campaignId}:create-ad-set`,
    );
    created.adSetId = resourceId(adSetOutput) ?? undefined;
    if (!created.adSetId) throw new Error("Meta did not return an ad set ID.");
    const { error: persistAdSetError } = await admin
      .from("campaigns")
      .update({ provider_data: created, updated_at: new Date().toISOString() })
      .eq("id", campaignId);
    if (persistAdSetError)
      throw new Error("Meta created the ad set but Kaliza could not persist its reference.");

    const adOutput = await runMetaTool(
      "meta_ads_create_ad",
      {
        accountId,
        pageId,
        adSetId: created.adSetId,
        name: `${data.name} ad`,
        headline: data.headline,
        primaryText: data.primaryText,
        destinationUrl: data.destinationUrl,
        imageUrl: data.imageUrl,
        callToAction: data.callToAction,
        status: "PAUSED",
      },
      `campaign:${campaignId}:create-ad`,
    );
    created.adId = resourceId(adOutput) ?? undefined;
    if (!created.adId) throw new Error("Meta did not return an ad ID.");
    const { error: persistAdError } = await admin
      .from("campaigns")
      .update({ provider_data: created, updated_at: new Date().toISOString() })
      .eq("id", campaignId);
    if (persistAdError)
      throw new Error("Meta created the ad but Kaliza could not persist its reference.");

    await runMetaTool(
      "meta_ads_set_ad_status",
      { accountId, adId: created.adId, status: "ACTIVE" },
      `campaign:${campaignId}:activate-ad`,
    );
    await runMetaTool(
      "meta_ads_set_ad_set_status",
      { accountId, adSetId: created.adSetId, status: "ACTIVE" },
      `campaign:${campaignId}:activate-ad-set`,
    );
    await runMetaTool(
      "meta_ads_set_campaign_status",
      { accountId, campaignId: created.campaignId, status: "ACTIVE" },
      `campaign:${campaignId}:activate-campaign`,
    );

    const providerData = {
      ...created,
      accountId,
      pageId,
      destinationUrl: data.destinationUrl,
      imageUrl: data.imageUrl,
      startsAt: startedAt.toISOString(),
      endsAt: endsAt.toISOString(),
    };
    const { error: updateError } = await admin
      .from("campaigns")
      .update({
        provider_campaign_id: created.campaignId,
        status: "active",
        pause_reason: null,
        provider_data: providerData,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaignId);
    if (updateError) {
      await runMetaTool(
        "meta_ads_set_campaign_status",
        { accountId, campaignId: created.campaignId, status: "PAUSED" },
        `campaign:${campaignId}:finalize-rollback`,
      ).catch(() => undefined);
      throw new Error(
        "The campaign is active in Meta but Kaliza could not finalize its record. It has been paused for reconciliation.",
      );
    }
    await admin.from("businesses").update({ marketing_status: "active" }).eq("id", data.businessId);
    await notifyKalizaUser({
      admin,
      userId: user.id,
      businessId: data.businessId,
      category: "campaign",
      title: "Campaign is live",
      body: `Meta confirmed that "${data.name}" is active. Kaliza will monitor its delivery and performance.`,
      idempotencyKey: `campaign:${campaignId}:active`,
    });
    return {
      ok: true as const,
      campaignId,
      providerCampaignId: created.campaignId,
      adSetId: created.adSetId ?? null,
      adId: created.adId ?? null,
      status: "active",
    };
  } catch (error) {
    if (isZernioOutcomeUnknown(error) && !created.campaignId) {
      const reconciliationData = {
        ...created,
        providerOutcomeUnknown: true,
        lastProviderError: error instanceof Error ? error.message : "Unknown provider outcome",
      };
      await admin
        .from("campaigns")
        .update({
          status: "pending_approval",
          pause_reason: "provider_outcome_unknown",
          provider_data: reconciliationData,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaignId);
      await admin
        .from("businesses")
        .update({ marketing_status: "provider_pause_pending" })
        .eq("id", data.businessId);
      await notifyKalizaUser({
        admin,
        userId: user.id,
        businessId: data.businessId,
        category: "campaign",
        title: "Campaign creation needs reconciliation",
        body: "Meta did not confirm whether the campaign was created. Its advertising budget remains reserved. Do not retry this request; the campaign must be checked in the central Meta account first.",
        idempotencyKey: "campaign:" + campaignId + ":outcome-unknown",
      });
      throw new Error(
        "Meta did not confirm campaign creation. Funds remain reserved while the provider outcome is reconciled; do not retry this campaign request.",
      );
    }
    let providerPauseConfirmed = !created.campaignId;
    if (created.campaignId) {
      try {
        await runMetaTool(
          "meta_ads_set_campaign_status",
          { accountId, campaignId: created.campaignId, status: "PAUSED" },
          `campaign:${campaignId}:rollback-pause`,
        );
        providerPauseConfirmed = true;
      } catch (pauseError) {
        providerPauseConfirmed = false;
        console.error(
          "Partial campaign could not be paused in Meta",
          created.campaignId,
          pauseError,
        );
      }
    }
    if (created.adSetId)
      await runMetaTool(
        "meta_ads_set_ad_set_status",
        { accountId, adSetId: created.adSetId, status: "PAUSED" },
        `campaign:${campaignId}:rollback-ad-set`,
      ).catch(() => undefined);
    if (created.adId)
      await runMetaTool(
        "meta_ads_set_ad_status",
        { accountId, adId: created.adId, status: "PAUSED" },
        `campaign:${campaignId}:rollback-ad`,
      ).catch(() => undefined);
    if (providerPauseConfirmed) {
      const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
        p_campaign_id: campaignId,
        p_reason: "Campaign setup failed; Meta pause confirmed and reservation released",
      });
      if (releaseError) {
        await admin
          .from("campaigns")
          .update({
            status: "pending_approval",
            provider_campaign_id: created.campaignId ?? null,
            pause_reason: "reservation_release_pending",
            provider_data: created,
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaignId);
        await admin
          .from("businesses")
          .update({ marketing_status: "provider_pause_pending" })
          .eq("id", data.businessId);
        await notifyKalizaUser({
          admin,
          userId: user.id,
          businessId: data.businessId,
          category: "campaign",
          title: "Campaign budget needs reconciliation",
          body: "Meta confirmed the campaign is paused, but Kaliza could not release its unused reservation. The funds remain held for administrator reconciliation.",
          idempotencyKey: "campaign:" + campaignId + ":reservation-release-pending",
        });
        throw new Error(
          "Meta paused the campaign, but its reservation could not be released. Funds remain held for reconciliation.",
        );
      }
      const { error: finalizeError } = await admin
        .from("campaigns")
        .update({
          status: "failed",
          provider_campaign_id: created.campaignId ?? null,
          pause_reason: "provider_creation_failed",
          provider_data: created,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaignId);
      if (finalizeError)
        throw new Error(
          "The failed campaign reservation was released, but its status needs administrator reconciliation.",
        );
    } else {
      await admin
        .from("campaigns")
        .update({
          status: "active",
          provider_campaign_id: created.campaignId,
          pause_reason: "provider_pause_pending",
          provider_data: created,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaignId);
      await admin
        .from("businesses")
        .update({ marketing_status: "provider_pause_pending" })
        .eq("id", data.businessId);
      await notifyKalizaUser({
        admin,
        userId: user.id,
        businessId: data.businessId,
        category: "campaign",
        title: "Campaign needs attention",
        body: "Meta did not confirm that a partially created campaign was paused. Its budget remains reserved and new campaign launches are blocked until the pause is confirmed.",
        idempotencyKey: `campaign:${campaignId}:pause-pending`,
      });
    }
    throw error;
  }
}


const createPostBoostSchema = authSchema.extend({
  requestId: z.string().uuid(),
  name: z.string().trim().min(3).max(120),
  postId: z.string().min(8).max(200),
  budgetMinor: z.number().int().positive(),
  destinationUrl: z.string().url().refine((v) => v.startsWith("https://")),
  countryCode: z.string().length(2).toUpperCase(),
  callToAction: z.enum(["LEARN_MORE","SHOP_NOW","SIGN_UP","BOOK_NOW","CONTACT_US","GET_QUOTE","ORDER_NOW","BUY_NOW"]).default("LEARN_MORE"),
  ownerApproved: z.literal(true),
});

/** Stage a boost against a published Kaliza post. No ad-network spend occurs until the owner confirms. */
export const stageZernioPostBoost = createServerFn({ method: "POST" })
  .inputValidator(createPostBoostSchema)
  .handler(async ({ data }) => {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
      throw new Error("Meta campaign execution is disabled.");
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const [{ data: business }, { data: config }, { data: post }] = await Promise.all([
      admin.from("businesses").select("id,marketing_status").eq("id", data.businessId).eq("owner_id", user.id).maybeSingle(),
      admin.from("platform_config").select("currency,currency_precision,meta_currency_minor_unit_factor,min_active_balance_minor,meta_execution_enabled,campaign_default_duration_days").eq("id", true).single(),
      admin.from("zernio_posts").select("provider_post_id,platforms,status").eq("business_id", data.businessId).eq("provider_post_id", data.postId).maybeSingle(),
    ]);
    if (!business) throw new Error("Business access denied.");
    if (!config?.meta_execution_enabled) throw new Error("Meta execution is disabled by an administrator.");
    if (["withdrawal_pending","provider_pause_pending","low_balance"].includes(business.marketing_status))
      throw new Error("Marketing is blocked until the pending pause, withdrawal or low-balance condition is resolved.");
    if (!post || post.status !== "published")
      throw new Error("Only a post confirmed as published by Zernio can be boosted.");
    const targets = Array.isArray(post.platforms) ? post.platforms as Array<Record<string, unknown>> : [];
    if (!targets.some((target) => ["facebook","instagram"].includes(String(target["platform"]))))
      throw new Error("The selected post is not published on Facebook or Instagram.");

    const accountId = centralMetaAccountId();
    const accountResult = await runMetaTool("meta_ads_get_account", { accountId });
    const accountOuter = accountResult as Record<string, unknown>;
    const account = (accountOuter["resource"] && typeof accountOuter["resource"] === "object" ? accountOuter["resource"] : accountOuter) as Record<string, unknown>;
    if (String(account["currency"] ?? "") !== config.currency)
      throw new Error("The central Meta ad account currency must match the Kaliza advertising wallet currency.");
    if (account["account_status"] !== undefined && account["account_status"] !== 1 && account["account_status"] !== "ACTIVE")
      throw new Error("The central Meta ad account is not active.");

    const durationDays = Number(config.campaign_default_duration_days);
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 90)
      throw new Error("Campaign duration policy is invalid.");
    const { data: reservation, error: reserveError } = await admin.rpc("kaliza_reserve_campaign_budget", {
      p_business_id: data.businessId, p_user_id: user.id, p_request_id: data.requestId,
      p_name: data.name, p_objective: "OUTCOME_TRAFFIC", p_budget_minor: data.budgetMinor,
    });
    if (reserveError || !reservation || typeof reservation !== "object")
      throw new Error(reserveError?.message ?? "Campaign budget could not be reserved.");
    const reservationData = reservation as { campaign_id?: string; existing?: boolean };
    if (!reservationData.campaign_id) throw new Error("Campaign reservation returned an invalid reference.");
    const campaignId = reservationData.campaign_id;
    if (reservationData.existing) {
      const { data: existing } = await admin.from("campaigns").select("status,provider_data").eq("id", campaignId).single();
      const providerData = existing?.provider_data as Record<string, unknown> | null;
      if (existing?.status === "active") return { ok: true as const, campaignId, status: "active" as const };
      if (existing?.status === "pending_approval" && typeof providerData?.["stagedChangeId"] === "string")
        return { ok: true as const, campaignId, stagedChangeId: providerData["stagedChangeId"], status: "pending_approval" as const };
      throw new Error("This boost request is already processing or needs reconciliation. Do not submit another request.");
    }

    const startsAt = new Date(Date.now() + 60_000);
    const endsAt = new Date(startsAt.getTime() + durationDays * 24 * 60 * 60 * 1000);
    try {
      const adAccountId = await getZernioCentralMetaAdAccountId();
      const staged = await createZernioPostBoost({
        adAccountId, postId: data.postId, name: data.name,
        budgetAmount: data.budgetMinor / Math.pow(10, Number(config.currency_precision)),
        currency: config.currency, destinationUrl: data.destinationUrl,
        startDate: startsAt.toISOString(), endDate: endsAt.toISOString(),
        callToAction: data.callToAction, countries: [data.countryCode],
      });
      if (!staged.id || staged.status !== "staged")
        throw new ZernioRunError("outcome_unknown", "Zernio did not return a staged boost change identifier. The reservation remains held for reconciliation.");
      const providerData = {
        operation: "zernio_post_boost",
        stagedChangeId: staged.id,
        zernioPostId: data.postId,
        adAccountId,
        destinationUrl: data.destinationUrl,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        providerChange: staged,
      };
      const { error: updateError } = await admin.from("campaigns").update({
        status: "pending_approval",
        pause_reason: "customer_approval_pending",
        provider_data: providerData,
        updated_at: new Date().toISOString(),
      }).eq("id", campaignId);
      if (updateError) throw new Error("Zernio staged the boost but Kaliza could not persist its confirmation reference.");
      await notifyKalizaUser({
        admin, userId: user.id, businessId: data.businessId, category: "campaign",
        title: "Post boost is ready for confirmation",
        body: `"${data.name}" is staged. Its ${config.currency} advertising allocation is reserved; no ad spend begins until you confirm.`,
        idempotencyKey: `campaign:${campaignId}:boost-staged`,
      });
      return { ok: true as const, campaignId, stagedChangeId: staged.id, status: "pending_approval" as const };
    } catch (error) {
      if (isZernioOutcomeUnknown(error)) {
        await admin.from("campaigns").update({
          status: "pending_approval", pause_reason: "provider_outcome_unknown",
          provider_data: { operation: "zernio_post_boost", providerOutcomeUnknown: true, postId: data.postId },
          updated_at: new Date().toISOString(),
        }).eq("id", campaignId);
        await admin.from("businesses").update({ marketing_status: "provider_pause_pending" }).eq("id", data.businessId);
        throw new Error("Zernio did not confirm the staged boost. The budget remains reserved while Kaliza reconciles the provider state.");
      }
      const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
        p_campaign_id: campaignId, p_reason: "Zernio post boost staging failed; no provider ad was launched",
      });
      if (releaseError) {
        await admin.from("campaigns").update({
          status: "pending_approval", pause_reason: "reservation_release_pending",
          provider_data: { operation: "zernio_post_boost", error: error instanceof Error ? error.message : "staging failed" },
          updated_at: new Date().toISOString(),
        }).eq("id", campaignId);
        throw new Error("The boost was not staged, but Kaliza could not release its reservation. Funds remain held for reconciliation.");
      }
      await admin.from("campaigns").update({
        status: "failed", pause_reason: "provider_creation_failed",
        provider_data: { operation: "zernio_post_boost", error: error instanceof Error ? error.message : "staging failed" },
        updated_at: new Date().toISOString(),
      }).eq("id", campaignId);
      throw error;
    }
  });

export const confirmZernioPostBoost = createServerFn({ method: "POST" })
  .inputValidator(authSchema.extend({ campaignId: z.string().uuid(), ownerApproved: z.literal(true) }))
  .handler(async ({ data }) => {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true") throw new Error("Meta campaign execution is disabled.");
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: campaign } = await admin.from("campaigns")
      .select("id,business_id,status,provider_data").eq("id", data.campaignId)
      .eq("business_id", data.businessId).maybeSingle();
    if (!campaign) throw new Error("Campaign not found.");
    const { data: business } = await admin.from("businesses").select("owner_id,marketing_status").eq("id", data.businessId).maybeSingle();
    if (business?.owner_id !== user.id) throw new Error("Business access denied.");
    if (["withdrawal_pending","provider_pause_pending","low_balance"].includes(String(business.marketing_status)))
      throw new Error("This business is currently blocked from launching ads. Resolve the pending pause, withdrawal or low-balance condition first.");
    if (campaign.status !== "pending_approval") throw new Error("This boost is not waiting for owner confirmation.");
    const providerData = campaign.provider_data as Record<string, unknown> | null;
    const changeId = typeof providerData?.["stagedChangeId"] === "string" ? providerData["stagedChangeId"] : null;
    if (!changeId) throw new Error("The staged Zernio boost reference is missing. Reconciliation is required.");
    try {
      const result = await confirmZernioAdChange(changeId);
      const updatedData = { ...providerData, providerChange: result, confirmation: "submitted" };
      if (result.status === "failed") {
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id, p_reason: "Zernio rejected the staged boost during confirmation",
        });
        if (releaseError) throw new Error("Zernio rejected the boost, but Kaliza could not release its reservation.");
        await admin.from("campaigns").update({
          status: "failed", pause_reason: "provider_creation_failed", provider_data: updatedData,
          updated_at: new Date().toISOString(),
        }).eq("id", campaign.id);
        return { ok: false as const, campaignId: campaign.id, status: "failed" as const };
      }
      const resultData = result.result && typeof result.result === "object" ? result.result as Record<string, unknown> : {};
      const providerCampaignId = typeof resultData["campaignId"] === "string" ? resultData["campaignId"] : null;
      if (result.status === "confirmed" && providerCampaignId) {
        await admin.from("campaigns").update({
          provider_campaign_id: providerCampaignId, status: "active", pause_reason: null,
          provider_data: { ...updatedData, providerCampaignId },
          updated_at: new Date().toISOString(),
        }).eq("id", campaign.id);
        await admin.from("businesses").update({ marketing_status: "active" }).eq("id", data.businessId);
        await notifyKalizaUser({
          admin, userId: user.id, businessId: data.businessId, category: "campaign",
          title: "Post boost is live", body: "Zernio confirmed the post boost. Kaliza will monitor its delivery and performance.",
          idempotencyKey: `campaign:${campaign.id}:boost-confirmed`,
        });
        return { ok: true as const, campaignId: campaign.id, providerCampaignId, status: "active" as const };
      }
      await admin.from("campaigns").update({
        status: "pending_approval", pause_reason: "provider_job_pending",
        provider_data: { ...updatedData, jobId: result.job?.id ?? null },
        updated_at: new Date().toISOString(),
      }).eq("id", campaign.id);
      return { ok: true as const, campaignId: campaign.id, status: "pending" as const };
    } catch (error) {
      await admin.from("campaigns").update({
        status: "pending_approval", pause_reason: "provider_outcome_unknown",
        provider_data: { ...providerData, confirmationOutcomeUnknown: true },
        updated_at: new Date().toISOString(),
      }).eq("id", campaign.id);
      throw new Error("Zernio did not confirm the boost activation outcome. The budget remains reserved; do not retry.");
    }
  });

export const createMetaCampaign = createServerFn({ method: "POST" })
  .inputValidator(createSchema)
  .handler(async ({ data }) => {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
      throw new Error("Meta campaign execution is disabled.");
    const user = await resolveUser(data.accessToken);
    return executeMetaTrafficCampaign(getAdminClient(), user, data);
  });

export const pauseMetaCampaign = createServerFn({ method: "POST" })
  .inputValidator(
    authSchema.extend({ campaignId: z.string().uuid(), requestId: z.string().uuid() }),
  )
  .handler(async ({ data }) => {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
      throw new Error("Meta campaign execution is disabled.");
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: campaign } = await admin
      .from("campaigns")
      .select("id,business_id,created_by,provider_campaign_id,status,reserved_minor")
      .eq("id", data.campaignId)
      .eq("business_id", data.businessId)
      .maybeSingle();
    if (!campaign) throw new Error("Campaign not found.");
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    if (!campaign.provider_campaign_id) throw new Error("Campaign has no confirmed Meta ID.");
    if (campaign.status === "paused") return { ok: true as const, status: "paused" };
    await runMetaTool(
      "meta_ads_set_campaign_status",
      {
        accountId: centralMetaAccountId(),
        campaignId: campaign.provider_campaign_id,
        status: "PAUSED",
      },
      `campaign:${campaign.id}:owner-pause:${data.requestId}`,
    );
    const { error } = await admin
      .from("campaigns")
      .update({
        status: "paused",
        pause_reason: "owner_requested",
        manually_paused: true,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaign.id);
    if (error)
      throw new Error(
        "Meta paused the campaign, but Kaliza could not update its local status. Reserved funds remain held for reconciliation.",
      );
    const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
      p_campaign_id: campaign.id,
      p_reason: "Unused campaign allocation released after owner-requested pause.",
    });
    if (releaseError)
      throw new Error(
        "Campaign paused, but unused funds could not be released. Administrator reconciliation is required.",
      );
    await notifyKalizaUser({
      admin,
      userId: campaign.created_by ?? user.id,
      businessId: data.businessId,
      category: "campaign",
      title: "Campaign paused",
      body: "Your campaign has been paused and its unused reserved allocation has been released.",
      idempotencyKey: "campaign:" + campaign.id + ":owner-paused",
    });
    return { ok: true as const, status: "paused" };
  });

export async function syncMetaCampaignInsightsForBusiness(
  admin: ReturnType<typeof getAdminClient>,
  user: { id: string },
  businessId: string,
) {
  const { data: business } = await admin
    .from("businesses")
    .select("id,owner_id")
    .eq("id", businessId)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) throw new Error("Business access denied.");
  const [{ data: campaigns, error: campaignError }, { data: config, error: configError }] =
    await Promise.all([
      admin
        .from("campaigns")
        .select(
          "id,created_by,provider_campaign_id,status,provider_data,budget_minor,reserved_minor,currency",
        )
        .eq("business_id", businessId)
        .not("provider_campaign_id", "is", null),
      admin.from("platform_config").select("currency_precision").eq("id", true).single(),
    ]);
  if (campaignError || configError || !config)
    throw new Error("Campaign reporting configuration is unavailable.");
  const allRows: Record<string, unknown>[] = [];
  let after: string | undefined;
  for (let page = 0; page < 5; page++) {
    const output = await runMetaTool("meta_ads_get_insights", {
      accountId: centralMetaAccountId(),
      query: {
        level: "campaign",
        fields: [
          "campaign_id",
          "campaign_name",
          "impressions",
          "reach",
          "clicks",
          "spend",
          "actions",
          "frequency",
          "date_start",
          "date_stop",
        ],
        dateRange: { preset: "last_30d" },
        timeIncrement: 1,
      },
      limit: 100,
      ...(after ? { after } : {}),
    });
    const rows = output["rows"];
    if (Array.isArray(rows)) allRows.push(...(rows as Record<string, unknown>[]));
    after = typeof output["after"] === "string" ? output["after"] : undefined;
    if (!after) break;
  }
  const precision = Number(config.currency_precision ?? 2);
  for (const row of allRows) {
    const campaign = (campaigns ?? []).find(
      (item) => item.provider_campaign_id === String(row["campaign_id"]),
    );
    if (!campaign) continue;
    const spendMinor = Math.round(Number(row["spend"] ?? 0) * Math.pow(10, precision));
    const clicks = Number(row["clicks"] ?? 0);
    const actions = Array.isArray(row["actions"])
      ? (row["actions"] as Record<string, unknown>[])
      : [];
    const preferred = [
      "lead",
      "onsite_conversion.lead_grouped",
      "messaging_conversation_started",
      "link_click",
      "landing_page_view",
    ];
    const resultAction = actions.find((action) =>
      preferred.includes(String(action["action_type"])),
    );
    const results = Number(resultAction?.["value"] ?? 0);
    const date = String(row["date_start"] ?? new Date().toISOString().slice(0, 10));
    const { error: reconcileError } = await admin.rpc("kaliza_reconcile_meta_spend", {
      p_campaign_id: campaign.id,
      p_spend_date: date,
      p_spend_minor: spendMinor,
    });
    if (reconcileError)
      throw new Error(
        "Meta spend was fetched but wallet reconciliation failed. The campaign balance is held for review.",
      );
    const { error: performanceError } = await admin.from("campaign_performance").upsert(
      {
        business_id: businessId,
        campaign_id: campaign.id,
        date,
        impressions: Number(row["impressions"] ?? 0),
        reach: Number(row["reach"] ?? 0),
        clicks,
        landing_page_views: Number(
          actions.find((action) => action["action_type"] === "landing_page_view")?.["value"] ?? 0,
        ),
        spend_minor: spendMinor,
        results,
        result_type: resultAction ? String(resultAction["action_type"]) : null,
        frequency: row["frequency"] == null ? null : Number(row["frequency"]),
        cpc_minor: clicks > 0 ? Math.round(spendMinor / clicks) : null,
        cost_per_result_minor: results > 0 ? Math.round(spendMinor / results) : null,
        raw_metrics: row,
      },
      { onConflict: "campaign_id,date" },
    );
    if (performanceError)
      throw new Error("Meta metrics could not be stored after spend reconciliation.");
  }
  let completed = 0;
  for (const campaign of campaigns ?? []) {
    if (campaign.status !== "active") continue;
    const providerData =
      campaign.provider_data && typeof campaign.provider_data === "object"
        ? (campaign.provider_data as Record<string, unknown>)
        : {};
    const endsAt =
      typeof providerData["endsAt"] === "string" ? new Date(providerData["endsAt"]) : null;
    if (endsAt && Number.isFinite(endsAt.getTime()) && endsAt.getTime() <= Date.now()) {
      try {
        await runMetaTool(
          "meta_ads_set_campaign_status",
          {
            accountId: centralMetaAccountId(),
            campaignId: campaign.provider_campaign_id,
            status: "PAUSED",
          },
          `campaign:${campaign.id}:scheduled-end`,
        );
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason: "Campaign reached its configured end date; unused budget released",
        });
        if (releaseError)
          throw new Error(
            "Meta paused the campaign but its unused reservation could not be released.",
          );
        const { error: completeError } = await admin
          .from("campaigns")
          .update({
            status: "completed",
            pause_reason: "scheduled_end",
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id);
        if (completeError)
          throw new Error(
            "Campaign budget was reconciled but local completion status could not be saved.",
          );
        await notifyKalizaUser({
          admin,
          userId: campaign.created_by,
          businessId: businessId,
          category: "campaign",
          title: "Campaign completed",
          body: "The campaign reached its configured end date. Any unused reserved budget has been released back to the business wallet.",
          idempotencyKey: `campaign:${campaign.id}:completed`,
        });
        completed++;
      } catch (error) {
        console.error("Campaign end reconciliation failed", campaign.id, error);
      }
    }
  }
  await admin
    .from("campaigns")
    .update({ last_synced_at: new Date().toISOString() })
    .eq("business_id", businessId);
  await notifyLowAdvertisingBalance(admin, businessId, business.owner_id);
  return { synced: allRows.length, completed };
}

export const syncMetaCampaignInsights = createServerFn({ method: "POST" })
  .inputValidator(authSchema)
  .handler(async ({ data }) => {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
      throw new Error("Meta connection is disabled.");
    const user = await resolveUser(data.accessToken);
    return syncMetaCampaignInsightsForBusiness(getAdminClient(), user, data.businessId);
  });
export async function syncAllMetaCampaignInsights(admin: ReturnType<typeof getAdminClient>) {
  if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
    return { synced: 0, completed: 0, skipped: true };
  const [{ data: campaigns, error: campaignError }, { data: config, error: configError }] =
    await Promise.all([
      admin
        .from("campaigns")
        .select(
          "id,business_id,created_by,provider_campaign_id,status,provider_data,budget_minor,reserved_minor,currency,last_synced_at",
        )
        .not("provider_campaign_id", "is", null),
      admin
        .from("platform_config")
        .select("currency_precision,meta_execution_enabled,meta_sync_interval_minutes")
        .eq("id", true)
        .single(),
    ]);
  if (campaignError || configError || !config)
    throw new Error("Scheduled Meta reporting configuration is unavailable.");
  if (!config.meta_execution_enabled || !campaigns?.length)
    return { synced: 0, completed: 0, skipped: false };
  const syncIntervalMinutes = Math.max(
    5,
    Math.min(1440, Number(config.meta_sync_interval_minutes ?? 15)),
  );
  const dueBefore = Date.now() - syncIntervalMinutes * 60 * 1000;
  const dueCampaigns = campaigns.filter(
    (item) =>
      !item.last_synced_at ||
      !Number.isFinite(new Date(item.last_synced_at).getTime()) ||
      new Date(item.last_synced_at).getTime() <= dueBefore,
  );
  const allRows: Record<string, unknown>[] = [];
  let after: string | undefined;
  if (dueCampaigns.length) {
    for (let page = 0; page < 5; page++) {
      const output = await runMetaTool("meta_ads_get_insights", {
        accountId: centralMetaAccountId(),
        query: {
          level: "campaign",
          fields: [
            "campaign_id",
            "campaign_name",
            "impressions",
            "reach",
            "clicks",
            "spend",
            "actions",
            "frequency",
            "date_start",
            "date_stop",
          ],
          dateRange: { preset: "last_30d" },
          timeIncrement: 1,
        },
        limit: 100,
        ...(after ? { after } : {}),
      });
      if (Array.isArray(output["rows"]))
        allRows.push(...(output["rows"] as Record<string, unknown>[]));
      after = typeof output["after"] === "string" ? output["after"] : undefined;
      if (!after) break;
    }
  }
  const precision = Number(config.currency_precision ?? 2);
  for (const row of allRows) {
    const campaign = dueCampaigns.find(
      (item) => item.provider_campaign_id === String(row["campaign_id"]),
    );
    if (!campaign) continue;
    const spendMinor = Math.round(Number(row["spend"] ?? 0) * Math.pow(10, precision));
    const clicks = Number(row["clicks"] ?? 0);
    const actions = Array.isArray(row["actions"])
      ? (row["actions"] as Record<string, unknown>[])
      : [];
    const preferred = [
      "lead",
      "onsite_conversion.lead_grouped",
      "messaging_conversation_started",
      "link_click",
      "landing_page_view",
    ];
    const resultAction = actions.find((action) =>
      preferred.includes(String(action["action_type"])),
    );
    const results = Number(resultAction?.["value"] ?? 0);
    const date = String(row["date_start"] ?? new Date().toISOString().slice(0, 10));
    const { error: reconcileError } = await admin.rpc("kaliza_reconcile_meta_spend", {
      p_campaign_id: campaign.id,
      p_spend_date: date,
      p_spend_minor: spendMinor,
    });
    if (reconcileError)
      throw new Error("Scheduled Meta spend reconciliation failed for campaign " + campaign.id);
    const { error: performanceError } = await admin.from("campaign_performance").upsert(
      {
        business_id: campaign.business_id,
        campaign_id: campaign.id,
        date,
        impressions: Number(row["impressions"] ?? 0),
        reach: Number(row["reach"] ?? 0),
        clicks,
        landing_page_views: Number(
          actions.find((action) => action["action_type"] === "landing_page_view")?.["value"] ?? 0,
        ),
        spend_minor: spendMinor,
        results,
        result_type: resultAction ? String(resultAction["action_type"]) : null,
        frequency: row["frequency"] == null ? null : Number(row["frequency"]),
        cpc_minor: clicks > 0 ? Math.round(spendMinor / clicks) : null,
        cost_per_result_minor: results > 0 ? Math.round(spendMinor / results) : null,
        raw_metrics: row,
      },
      { onConflict: "campaign_id,date" },
    );
    if (performanceError)
      throw new Error("Scheduled Meta performance write failed for campaign " + campaign.id);
  }
  let completed = 0;
  for (const campaign of campaigns) {
    if (campaign.status !== "active") continue;
    const providerData =
      campaign.provider_data && typeof campaign.provider_data === "object"
        ? (campaign.provider_data as Record<string, unknown>)
        : {};
    const endsAt =
      typeof providerData["endsAt"] === "string" ? new Date(providerData["endsAt"]) : null;
    if (endsAt && Number.isFinite(endsAt.getTime()) && endsAt.getTime() <= Date.now()) {
      try {
        await runMetaTool(
          "meta_ads_set_campaign_status",
          {
            accountId: centralMetaAccountId(),
            campaignId: campaign.provider_campaign_id,
            status: "PAUSED",
          },
          "campaign:" + campaign.id + ":scheduled-end",
        );
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason: "Campaign reached its configured end date; unused budget released",
        });
        if (releaseError)
          throw new Error(
            "Meta paused the campaign but its unused reservation could not be released.",
          );
        const { error: completeError } = await admin
          .from("campaigns")
          .update({
            status: "completed",
            pause_reason: "scheduled_end",
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id);
        if (completeError)
          throw new Error(
            "Campaign budget was reconciled but local completion status could not be saved.",
          );
        await notifyKalizaUser({
          admin,
          userId: campaign.created_by,
          businessId: campaign.business_id,
          category: "campaign",
          title: "Campaign completed",
          body: "The campaign reached its configured end date. Any unused reserved budget has been released back to the business wallet.",
          idempotencyKey: "campaign:" + campaign.id + ":completed",
        });
        completed++;
      } catch (error) {
        console.error("Scheduled campaign end reconciliation failed", campaign.id, error);
      }
    }
  }
  if (dueCampaigns.length) {
    const { error: syncError } = await admin
      .from("campaigns")
      .update({ last_synced_at: new Date().toISOString() })
      .in(
        "id",
        dueCampaigns.map((item) => item.id),
      );
    if (syncError) throw new Error("Meta reporting timestamps could not be saved.");
  }
  const businessIds = [...new Set(campaigns.map((campaign) => campaign.business_id))];
  if (businessIds.length) {
    const { data: businesses } = await admin
      .from("businesses")
      .select("id,owner_id")
      .in("id", businessIds);
    for (const business of businesses ?? [])
      await notifyLowAdvertisingBalance(admin, business.id, business.owner_id);
  }
  return { synced: allRows.length, completed, skipped: dueCampaigns.length === 0 };
}

const optimizationPolicySchema = authSchema.extend({
  enabled: z.boolean(),
  autoPauseNoResults: z.boolean(),
  autoPauseHighFrequency: z.boolean(),
  autoPauseHighCost: z.boolean(),
  autoPauseDailySpend: z.boolean(),
  lookbackDays: z.number().int().min(1).max(30),
  minClicks: z.number().int().min(1).max(100000),
  minResults: z.number().int().min(1).max(100000),
  maxFrequency: z.number().min(1.1).max(100),
  maxCostPerResultMinor: z.number().int().positive().nullable(),
  maxDailySpendMinor: z.number().int().positive().nullable(),
  cooldownHours: z.number().int().min(1).max(168),
});
export const getCampaignOptimizationPolicy = createServerFn({ method: "POST" })
  .inputValidator((v) => authSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    const [{ data: policy }, { data: config }] = await Promise.all([
      admin
        .from("campaign_optimization_policies")
        .select("*")
        .eq("business_id", data.businessId)
        .maybeSingle(),
      admin
        .from("platform_config")
        .select(
          "campaign_optimizer_default_lookback_days,campaign_optimizer_default_min_clicks,campaign_optimizer_default_max_frequency,campaign_optimizer_default_cooldown_hours,campaign_optimizer_default_min_results",
        )
        .eq("id", true)
        .single(),
    ]);
    return (
      policy ?? {
        business_id: data.businessId,
        enabled: false,
        auto_pause_no_results: false,
        auto_pause_high_frequency: false,
        auto_pause_high_cost: false,
        auto_pause_daily_spend: false,
        lookback_days: config?.campaign_optimizer_default_lookback_days ?? 7,
        min_clicks: config?.campaign_optimizer_default_min_clicks ?? 30,
        min_results: config?.campaign_optimizer_default_min_results ?? 1,
        max_frequency: config?.campaign_optimizer_default_max_frequency ?? 4,
        max_cost_per_result_minor: null,
        max_daily_spend_minor: null,
        cooldown_hours: config?.campaign_optimizer_default_cooldown_hours ?? 12,
        last_action_at: null,
      }
    );
  });
export const saveCampaignOptimizationPolicy = createServerFn({ method: "POST" })
  .inputValidator((v) => optimizationPolicySchema.parse(v))
  .handler(async ({ data }) => {
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const { data: business } = await admin
      .from("businesses")
      .select("id")
      .eq("id", data.businessId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!business) throw new Error("Business access denied.");
    if (data.autoPauseHighCost && !data.maxCostPerResultMinor)
      throw new Error("Set a maximum cost per result before enabling that rule.");
    if (data.autoPauseDailySpend && !data.maxDailySpendMinor)
      throw new Error("Set a maximum daily spend before enabling that rule.");
    const { accessToken, businessId, ...policy } = data;
    const { error } = await admin.from("campaign_optimization_policies").upsert(
      {
        business_id: businessId,
        enabled: policy.enabled,
        auto_pause_no_results: policy.autoPauseNoResults,
        auto_pause_high_frequency: policy.autoPauseHighFrequency,
        auto_pause_high_cost: policy.autoPauseHighCost,
        auto_pause_daily_spend: policy.autoPauseDailySpend,
        lookback_days: policy.lookbackDays,
        min_clicks: policy.minClicks,
        min_results: policy.minResults,
        max_frequency: policy.maxFrequency,
        max_cost_per_result_minor: policy.maxCostPerResultMinor,
        max_daily_spend_minor: policy.maxDailySpendMinor,
        cooldown_hours: policy.cooldownHours,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id" },
    );
    if (error) throw new Error("Campaign optimization rules could not be saved.");
    return { ok: true as const };
  });

export async function applyCampaignOptimizationPolicies(admin: ReturnType<typeof getAdminClient>) {
  if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true") return { paused: 0, skipped: true };
  const [{ data: config }, { data: policies, error: policyError }] = await Promise.all([
    admin
      .from("platform_config")
      .select("meta_execution_enabled,server_timezone")
      .eq("id", true)
      .single(),
    admin.from("campaign_optimization_policies").select("*").eq("enabled", true),
  ]);
  if (policyError) throw new Error("Campaign optimization policies could not be loaded.");
  if (!config?.meta_execution_enabled) return { paused: 0, skipped: true };
  let paused = 0;
  for (const policy of policies ?? []) {
    const { data: business } = await admin
      .from("businesses")
      .select("id,owner_id,marketing_status")
      .eq("id", policy.business_id)
      .maybeSingle();
    if (!business || business.marketing_status !== "active") continue;
    if (
      policy.last_action_at &&
      Date.now() - new Date(policy.last_action_at).getTime() <
        Number(policy.cooldown_hours) * 3600000
    )
      continue;
    const lookback = new Date(Date.now() - Number(policy.lookback_days) * 86400000)
      .toISOString()
      .slice(0, 10);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: config.server_timezone });
    const { data: campaigns, error: campaignError } = await admin
      .from("campaigns")
      .select(
        "id,business_id,created_by,provider_campaign_id,status,manually_paused,reserved_minor,currency,updated_at",
      )
      .eq("business_id", policy.business_id)
      .eq("status", "active")
      .not("provider_campaign_id", "is", null);
    if (campaignError) continue;
    for (const campaign of campaigns ?? []) {
      if (campaign.manually_paused) continue;
      const { data: metrics, error: metricsError } = await admin
        .from("campaign_performance")
        .select("date,clicks,results,spend_minor,frequency,cost_per_result_minor,impressions")
        .eq("campaign_id", campaign.id)
        .gte("date", lookback);
      if (metricsError || !metrics?.length) continue;
      const clicks = metrics.reduce((sum, row) => sum + Number(row.clicks ?? 0), 0);
      const results = metrics.reduce((sum, row) => sum + Number(row.results ?? 0), 0);
      const spend = metrics.reduce((sum, row) => sum + Number(row.spend_minor ?? 0), 0);
      const frequency = Math.max(...metrics.map((row) => Number(row.frequency ?? 0)));
      const todaySpend = metrics
        .filter((row) => row.date === today)
        .reduce((sum, row) => sum + Number(row.spend_minor ?? 0), 0);
      const costPerResult = results > 0 ? Math.round(spend / results) : null;
      let reason: string | null = null;
      if (
        policy.auto_pause_daily_spend &&
        policy.max_daily_spend_minor &&
        todaySpend >= Number(policy.max_daily_spend_minor)
      )
        reason = "daily_spend_limit";
      else if (
        policy.auto_pause_no_results &&
        clicks >= Number(policy.min_clicks) &&
        results < Number(policy.min_results)
      )
        reason = "no_results_after_minimum_clicks";
      else if (
        policy.auto_pause_high_cost &&
        policy.max_cost_per_result_minor &&
        results >= Number(policy.min_results) &&
        costPerResult !== null &&
        costPerResult > Number(policy.max_cost_per_result_minor)
      )
        reason = "cost_per_result_exceeded";
      else if (
        policy.auto_pause_high_frequency &&
        frequency > Number(policy.max_frequency) &&
        clicks >= Number(policy.min_clicks)
      )
        reason = "frequency_limit_exceeded";
      if (!reason) continue;
      const eventMetrics = {
        lookbackDays: policy.lookback_days,
        clicks,
        results,
        spendMinor: spend,
        todaySpendMinor: todaySpend,
        frequency,
        costPerResultMinor: costPerResult,
      };
      const actionKey =
        "campaign:" +
        campaign.id +
        ":optimizer:" +
        reason +
        ":" +
        String(campaign.updated_at ?? today);
      try {
        await runMetaTool(
          "meta_ads_set_campaign_status",
          {
            accountId: centralMetaAccountId(),
            campaignId: campaign.provider_campaign_id,
            status: "PAUSED",
          },
          actionKey,
        );
        const { error: updateError } = await admin
          .from("campaigns")
          .update({
            status: "paused",
            pause_reason: "auto_optimization:" + reason,
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id);
        if (updateError)
          throw new Error(
            "Meta paused the campaign but Kaliza could not update local state. Reserved funds remain held for reconciliation.",
          );
        const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason:
            "Unused campaign allocation released after automatic optimization pause: " + reason,
        });
        if (releaseError)
          throw new Error(
            "Campaign paused but unused budget release needs administrator reconciliation.",
          );
        await admin.from("campaign_optimization_events").insert({
          business_id: campaign.business_id,
          campaign_id: campaign.id,
          action: "pause",
          reason,
          metrics: eventMetrics,
          status: "succeeded",
        });
        await admin
          .from("campaign_optimization_policies")
          .update({
            last_action_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("business_id", policy.business_id);
        await notifyKalizaUser({
          admin,
          userId: campaign.created_by,
          businessId: campaign.business_id,
          category: "campaign",
          title: "Kaliza paused a campaign",
          body:
            "The campaign was paused by your optimization rules: " +
            reason.replaceAll("_", " ") +
            ". Review the latest performance before restarting it.",
          idempotencyKey: actionKey,
        });
        paused++;
      } catch (error) {
        await admin.from("campaign_optimization_events").insert({
          business_id: campaign.business_id,
          campaign_id: campaign.id,
          action: "pause",
          reason,
          metrics: eventMetrics,
          status: "failed",
        });
        console.error("Automatic campaign optimization failed", campaign.id, error);
      }
    }
  }
  return { paused, skipped: false };
}

export const resumeTrafficCampaign = createServerFn({ method: "POST" })
  .inputValidator(
    authSchema.extend({ campaignId: z.string().uuid(), requestId: z.string().uuid() }),
  )
  .handler(async ({ data }) => {
    if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
      throw new Error("Meta campaign execution is disabled by deployment configuration.");
    const user = await resolveUser(data.accessToken);
    const admin = getAdminClient();
    const [{ data: business }, { data: config }, { data: campaign }] = await Promise.all([
      admin
        .from("businesses")
        .select("id,owner_id,marketing_status")
        .eq("id", data.businessId)
        .eq("owner_id", user.id)
        .maybeSingle(),
      admin
        .from("platform_config")
        .select("meta_execution_enabled,min_active_balance_minor")
        .eq("id", true)
        .single(),
      admin
        .from("campaigns")
        .select(
          "id,business_id,created_by,status,provider_campaign_id,budget_minor,reserved_minor,currency,manually_paused,pause_reason",
        )
        .eq("id", data.campaignId)
        .eq("business_id", data.businessId)
        .maybeSingle(),
    ]);
    if (!business || !campaign) throw new Error("Campaign or business was not found.");
    if (!config?.meta_execution_enabled)
      throw new Error("Meta execution is disabled by an administrator.");
    if (business.marketing_status !== "active")
      throw new Error(
        "Marketing is paused for this business. Resolve the wallet or withdrawal state before resuming.",
      );
    if (campaign.status !== "paused" || !campaign.provider_campaign_id)
      throw new Error("Only a successfully created paused campaign can be resumed.");
    const { data: performance, error: performanceError } = await admin
      .from("campaign_performance")
      .select("spend_minor")
      .eq("campaign_id", campaign.id);
    if (performanceError)
      throw new Error("Campaign spend could not be reconciled before resuming.");
    const spent = (performance ?? []).reduce((sum, row) => sum + Number(row.spend_minor ?? 0), 0);
    const remaining = Number(campaign.budget_minor) - spent;
    if (remaining <= 0)
      throw new Error("The campaign has no remaining budget and cannot be resumed.");
    const { error: reserveError } = await admin.rpc("kaliza_reserve_campaign_resume", {
      p_user_id: user.id,
      p_business_id: data.businessId,
      p_campaign_id: campaign.id,
      p_request_id: data.requestId,
      p_budget_minor: remaining,
    });
    if (reserveError)
      throw new Error(reserveError.message || "Remaining campaign budget could not be reserved.");
    let providerResumed = false;
    try {
      await runMetaTool(
        "meta_ads_set_campaign_status",
        {
          accountId: centralMetaAccountId(),
          campaignId: campaign.provider_campaign_id,
          status: "ACTIVE",
        },
        "campaign:" + campaign.id + ":resume:" + data.requestId,
      );
      providerResumed = true;
      const { error: updateError } = await admin
        .from("campaigns")
        .update({
          status: "active",
          pause_reason: null,
          manually_paused: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaign.id);
      if (updateError)
        throw new Error(
          "Meta resumed the campaign but Kaliza could not update its local status. Administrator reconciliation is required.",
        );
      await notifyKalizaUser({
        admin,
        userId: campaign.created_by,
        businessId: data.businessId,
        category: "campaign",
        title: "Campaign resumed",
        body: "The campaign has been resumed with its remaining budget re-reserved.",
        idempotencyKey: "campaign:" + campaign.id + ":resumed:" + data.requestId,
      });
      return { ok: true as const, campaignId: campaign.id, remainingBudgetMinor: remaining };
    } catch (error) {
      if (providerResumed) {
        try {
          await runMetaTool(
            "meta_ads_set_campaign_status",
            {
              accountId: centralMetaAccountId(),
              campaignId: campaign.provider_campaign_id,
              status: "PAUSED",
            },
            "campaign:" + campaign.id + ":resume-rollback:" + data.requestId,
          );
          await admin.rpc("kaliza_release_campaign_reservation", {
            p_campaign_id: campaign.id,
            p_reason: "Campaign resume rollback succeeded; reserved allocation released.",
          });
        } catch (rollbackError) {
          console.error(
            "Campaign resume rollback requires administrator reconciliation",
            campaign.id,
            rollbackError,
          );
          await admin
            .from("campaigns")
            .update({
              status: "paused",
              pause_reason: "resume_reconciliation_required",
              updated_at: new Date().toISOString(),
            })
            .eq("id", campaign.id);
        }
      } else {
        await admin.rpc("kaliza_release_campaign_reservation", {
          p_campaign_id: campaign.id,
          p_reason:
            "Campaign resume failed before provider activation; reserved allocation released.",
        });
      }
      throw error;
    }
  });

const adminCampaignReconcileSchema = z.object({
  accessToken: z.string().min(20),
  campaignId: z.string().uuid(),
});
export const adminReconcileMetaCampaign = createServerFn({ method: "POST" })
  .inputValidator((v) => adminCampaignReconcileSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin, user } = await requireAdmin(data.accessToken);
    const { data: campaign, error } = await admin
      .from("campaigns")
      .select("*,businesses(owner_id,marketing_status,name)")
      .eq("id", data.campaignId)
      .maybeSingle();
    if (error || !campaign) throw new Error("Campaign reconciliation record not found.");
    if (
      campaign.status !== "pending_approval" &&
      ![
        "provider_outcome_unknown",
        "provider_pause_pending",
        "reservation_release_pending",
        "admin_reconciliation_failed",
      ].includes(String(campaign.pause_reason ?? ""))
    )
      throw new Error("This campaign does not require reconciliation.");
    const accountId = centralMetaAccountId();
    const providerData = (
      campaign.provider_data && typeof campaign.provider_data === "object"
        ? campaign.provider_data
        : {}
    ) as Record<string, unknown>;
    let providerCampaignId =
      typeof campaign.provider_campaign_id === "string" ? campaign.provider_campaign_id : null;
    let reservationReleased = false;
    const providerCampaignName = String(
      providerData["providerCampaignName"] ??
        campaign.name + " [KZ-" + campaign.id.slice(0, 8) + "]",
    );
    try {
      if (!providerCampaignId) {
        const listed = await runMetaTool("meta_ads_list_campaigns", { accountId, limit: 100 });
        const match = findNamedCampaign(listed, providerCampaignName);
        providerCampaignId = match ? resourceId(match) : null;
        if (!providerCampaignId) {
          await admin
            .from("campaigns")
            .update({
              pause_reason: "provider_outcome_unknown",
              provider_data: {
                ...providerData,
                lastReconciliationAt: new Date().toISOString(),
                lastReconciliationResult: "campaign_not_found",
              },
              updated_at: new Date().toISOString(),
            })
            .eq("id", campaign.id);
          return {
            ok: false as const,
            message:
              "No matching campaign was found in the central Meta account. The reservation remains held; retry reconciliation later.",
          };
        }
      }
      const adSetId = typeof providerData["adSetId"] === "string" ? providerData["adSetId"] : null;
      const adId = typeof providerData["adId"] === "string" ? providerData["adId"] : null;
      if (adId)
        await runMetaTool(
          "meta_ads_set_ad_status",
          { accountId, adId, status: "PAUSED" },
          `campaign:${campaign.id}:admin-reconcile-ad`,
        ).catch(() => undefined);
      if (adSetId)
        await runMetaTool(
          "meta_ads_set_ad_set_status",
          { accountId, adSetId, status: "PAUSED" },
          `campaign:${campaign.id}:admin-reconcile-ad-set`,
        ).catch(() => undefined);
      await runMetaTool(
        "meta_ads_set_campaign_status",
        { accountId, campaignId: providerCampaignId, status: "PAUSED" },
        `campaign:${campaign.id}:admin-reconcile-campaign`,
      );
      const verification = await runMetaTool("meta_ads_get_campaign", {
        accountId,
        campaignId: providerCampaignId,
      });
      const campaignStatus = String(resourceField(verification, "status") ?? "").toUpperCase();
      const effectiveStatus = String(
        resourceField(verification, "effective_status") ?? "",
      ).toUpperCase();
      const pausedStatuses = [
        "PAUSED",
        "ARCHIVED",
        "DISABLED",
        "CAMPAIGN_PAUSED",
        "ADSET_PAUSED",
        "AD_PAUSED",
      ];
      const providerStatus = effectiveStatus || campaignStatus;
      if (!pausedStatuses.includes(campaignStatus) && !pausedStatuses.includes(effectiveStatus))
        throw new Error("Meta did not confirm that the campaign is paused.");
      const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
        p_campaign_id: campaign.id,
        p_reason: "Administrator confirmed the Meta campaign is paused.",
      });
      if (releaseError)
        throw new Error(
          "Meta confirmed the campaign is paused, but the reservation could not be released.",
        );
      reservationReleased = true;
      const reconciledData = {
        ...providerData,
        providerCampaignName,
        providerCampaignId,
        adSetId,
        adId,
        reconciledBy: user.id,
        reconciledAt: new Date().toISOString(),
        providerStatus,
      };
      const lowBalancePause = providerData["pendingPauseReason"] === "low_balance";
      const { error: updateError } = await admin
        .from("campaigns")
        .update({
          provider_campaign_id: providerCampaignId,
          status: lowBalancePause ? "paused" : "failed",
          pause_reason: lowBalancePause ? "low_balance" : "admin_reconciled_paused",
          provider_data: reconciledData,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaign.id);
      if (updateError)
        throw new Error(
          "The reservation was released, but the campaign record needs administrator follow-up.",
        );
      const businessRecord = Array.isArray(campaign.businesses)
        ? campaign.businesses[0]
        : campaign.businesses;
      if (businessRecord?.marketing_status === "provider_pause_pending") {
        const [
          { count: pendingApproval, error: pendingApprovalError },
          { count: pendingPause, error: pendingPauseError },
        ] = await Promise.all([
          admin
            .from("campaigns")
            .select("id", { count: "exact", head: true })
            .eq("business_id", campaign.business_id)
            .eq("status", "pending_approval"),
          admin
            .from("campaigns")
            .select("id", { count: "exact", head: true })
            .eq("business_id", campaign.business_id)
            .in("pause_reason", [
              "provider_pause_pending",
              "reservation_release_pending",
              "provider_outcome_unknown",
              "admin_reconciliation_failed",
              "reservation_released_record_pending",
            ]),
        ]);
        if (
          !pendingApprovalError &&
          !pendingPauseError &&
          (pendingApproval ?? 0) === 0 &&
          (pendingPause ?? 0) === 0
        ) {
          const [
            { data: summaryRows, error: summaryError },
            { data: balanceConfig, error: balanceConfigError },
          ] = await Promise.all([
            admin.rpc("kaliza_get_wallet_summary", { p_business_id: campaign.business_id }),
            admin
              .from("platform_config")
              .select("min_active_balance_minor")
              .eq("id", true)
              .single(),
          ]);
          const summaryRow = Array.isArray(summaryRows)
            ? (summaryRows[0] as Record<string, unknown> | undefined)
            : undefined;
          if (!summaryError && !balanceConfigError && balanceConfig && summaryRow) {
            const remaining = Number(summaryRow["remaining_minor"]);
            const nextStatus =
              remaining < Number(balanceConfig.min_active_balance_minor) ? "low_balance" : "active";
            await admin
              .from("businesses")
              .update({ marketing_status: nextStatus, updated_at: new Date().toISOString() })
              .eq("id", campaign.business_id)
              .eq("marketing_status", "provider_pause_pending");
          }
        }
      }
      await admin.from("admin_audit_log").insert({
        actor_user_id: user.id,
        action: "meta_campaign_reconciled_paused",
        entity_type: "campaign",
        entity_id: campaign.id,
        details: { providerCampaignId, providerStatus },
      });
      const ownerId = businessRecord?.owner_id ?? campaign.created_by;
      if (ownerId)
        await notifyKalizaUser({
          admin,
          userId: ownerId,
          businessId: campaign.business_id,
          category: "campaign",
          title: "Campaign issue resolved",
          body: lowBalancePause
            ? "Kaliza confirmed the campaign is paused and released its unused advertising reservation. Its low-balance protection remains in effect until the wallet is replenished."
            : "Kaliza confirmed that the unresolved Meta campaign is paused and released its unused advertising reservation.",
          idempotencyKey: "campaign:" + campaign.id + ":admin-reconciled",
        });
      return {
        ok: true as const,
        message:
          "Meta confirmed the campaign is paused and its unused reservation has been released.",
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Meta campaign reconciliation failed.";
      await admin
        .from("campaigns")
        .update({
          status: "pending_approval",
          pause_reason: reservationReleased
            ? "reservation_released_record_pending"
            : "admin_reconciliation_failed",
          provider_data: {
            ...providerData,
            lastReconciliationAt: new Date().toISOString(),
            lastReconciliationError: message.slice(0, 500),
            reservationReleased,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaign.id);
      await admin
        .from("businesses")
        .update({ marketing_status: "provider_pause_pending" })
        .eq("id", campaign.business_id);
      throw new Error(
        reservationReleased
          ? "Meta is confirmed paused and the reservation has been released, but the campaign record needs finalization. Retry administrator reconciliation."
          : "Campaign remains reserved until Meta confirms it is paused. " + message,
      );
    }
  });


/**
 * Enforce the configured minimum unreserved advertising balance.
 * Campaigns paused by this policy are the only campaigns eligible for automatic
 * resume; owner/admin pauses and unrelated provider pauses are never overridden.
 */
export async function enforceLowAdvertisingBalances(admin: ReturnType<typeof getAdminClient>) {
  if (process.env["KALIZA_META_EXECUTION_ENABLED"] !== "true")
    return { paused: 0, resumed: 0, needsAttention: 0, skipped: true as const };

  const { data: config, error: configError } = await admin
    .from("platform_config")
    .select("meta_execution_enabled,min_active_balance_minor")
    .eq("id", true)
    .single();
  if (configError || !config)
    throw new Error("Minimum advertising balance policy could not be loaded.");
  if (!config.meta_execution_enabled)
    return { paused: 0, resumed: 0, needsAttention: 0, skipped: true as const };

  const threshold = Number(config.min_active_balance_minor);
  if (!Number.isSafeInteger(threshold) || threshold < 0)
    throw new Error("Minimum advertising balance policy is invalid.");

  const { data: businesses, error: businessesError } = await admin
    .from("businesses")
    .select("id,owner_id,marketing_status")
    .in("marketing_status", ["active", "low_balance"]);
  if (businessesError) throw new Error("Businesses could not be checked for low balances.");

  let paused = 0;
  let resumed = 0;
  let needsAttention = 0;

  for (const business of businesses ?? []) {
    const readLedger = async () => {
      const { data, error } = await admin.rpc("kaliza_get_wallet_summary", {
        p_business_id: business.id,
      });
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : undefined;
      if (error || !row) throw new Error("Advertising ledger could not be reconciled.");
      return Number(row["remaining_minor"]);
    };

    let available = await readLedger();
    let marketingStatus = business.marketing_status;

    if (available < threshold && marketingStatus === "active") {
      const { data: activeCampaigns, error: campaignsError } = await admin
        .from("campaigns")
        .select("id,created_by,provider_campaign_id,provider_data,manually_paused,updated_at")
        .eq("business_id", business.id)
        .eq("status", "active");
      if (campaignsError) {
        needsAttention++;
        continue;
      }

      let pauseFailed = false;
      for (const campaign of activeCampaigns ?? []) {
        try {
          if (!campaign.provider_campaign_id)
            throw new Error("An active campaign has no confirmed Meta campaign ID.");
          await runMetaTool(
            "meta_ads_set_campaign_status",
            {
              accountId: centralMetaAccountId(),
              campaignId: campaign.provider_campaign_id,
              status: "PAUSED",
            },
            "campaign:" +
              campaign.id +
              ":low-balance:" +
              String(campaign.updated_at ?? "initial"),
          );
          const { data: updatedCampaign, error: updateError } = await admin
            .from("campaigns")
            .update({
              status: "paused",
              pause_reason: "low_balance",
              updated_at: new Date().toISOString(),
            })
            .eq("id", campaign.id)
            .eq("status", "active")
            .select("id")
            .maybeSingle();
          if (updateError || !updatedCampaign)
            throw new Error("Meta paused the campaign but Kaliza could not persist its state.");
          const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
            p_campaign_id: campaign.id,
            p_reason: "Unused campaign allocation released after minimum advertising balance breach",
          });
          if (releaseError)
            throw new Error("Campaign paused but its unused reservation needs reconciliation.");

          paused++;
          await notifyKalizaUser({
            admin,
            userId: campaign.created_by,
            businessId: business.id,
            category: "campaign",
            title: "Campaign paused — low advertising balance",
            body: "Kaliza paused this campaign because the available advertising balance fell below the configured minimum. Its unused reserved budget was returned to your wallet.",
            idempotencyKey: "campaign:" + campaign.id + ":low-balance-paused",
          });
        } catch (error) {
          pauseFailed = true;
          needsAttention++;
          await admin
            .from("campaigns")
            .update({
              pause_reason: "provider_pause_pending",
              provider_data: {
                ...(campaign.provider_data && typeof campaign.provider_data === "object"
                  ? campaign.provider_data
                  : {}),
                pendingPauseReason: "low_balance",
              },
              updated_at: new Date().toISOString(),
            })
            .eq("id", campaign.id);
          await admin
            .from("businesses")
            .update({ marketing_status: "provider_pause_pending", updated_at: new Date().toISOString() })
            .eq("id", business.id);
          console.error("Low-balance campaign pause needs reconciliation", campaign.id, error);
        }
      }

      if (pauseFailed) {
        marketingStatus = "provider_pause_pending";
        await notifyLowAdvertisingBalance(admin, business.id, business.owner_id);
        await notifyKalizaUser({
          admin,
          userId: business.owner_id,
          businessId: business.id,
          category: "campaign",
          title: "Marketing pause needs attention",
          body: "Your available advertising balance fell below the minimum, but Kaliza could not confirm every Meta campaign pause. New marketing actions are blocked until the provider state is reconciled.",
          idempotencyKey: "business:" + business.id + ":low-balance-pause-reconciliation",
        });
      } else {
        available = await readLedger();
        marketingStatus = available < threshold ? "low_balance" : "active";
        const { error: statusError } = await admin
          .from("businesses")
          .update({ marketing_status: marketingStatus, updated_at: new Date().toISOString() })
          .eq("id", business.id)
          .eq("marketing_status", "active");
        if (statusError) {
          needsAttention++;
          continue;
        }
        if (available < threshold)
          await notifyLowAdvertisingBalance(admin, business.id, business.owner_id);
      }
    } else if (marketingStatus === "low_balance" && available >= threshold) {
      const { error: activateError } = await admin
        .from("businesses")
        .update({ marketing_status: "active", updated_at: new Date().toISOString() })
        .eq("id", business.id)
        .eq("marketing_status", "low_balance");
      if (activateError) {
        needsAttention++;
        continue;
      }
      marketingStatus = "active";
    }

    // Also retry campaigns that could not be resumed on an earlier maintenance
    // pass, even if releasing a reservation already restored the free balance.
    if (marketingStatus !== "active" || available < threshold) continue;
    const { data: eligibleCampaigns, error: eligibleError } = await admin
      .from("campaigns")
      .select("id,created_by,provider_campaign_id,budget_minor,provider_data,manually_paused")
      .eq("business_id", business.id)
      .eq("status", "paused")
      .eq("pause_reason", "low_balance")
      .eq("manually_paused", false)
      .not("provider_campaign_id", "is", null);
    if (eligibleError) {
      needsAttention++;
      continue;
    }

    for (const campaign of eligibleCampaigns ?? []) {
      const providerData =
        campaign.provider_data && typeof campaign.provider_data === "object"
          ? (campaign.provider_data as Record<string, unknown>)
          : {};
      const endsAt =
        typeof providerData["endsAt"] === "string" ? new Date(providerData["endsAt"]) : null;
      if (endsAt && Number.isFinite(endsAt.getTime()) && endsAt.getTime() <= Date.now()) {
        await admin
          .from("campaigns")
          .update({
            status: "completed",
            pause_reason: "scheduled_end",
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id)
          .eq("status", "paused");
        continue;
      }

      const { data: performance, error: performanceError } = await admin
        .from("campaign_performance")
        .select("spend_minor")
        .eq("campaign_id", campaign.id);
      if (performanceError) {
        needsAttention++;
        continue;
      }
      const spent = (performance ?? []).reduce(
        (sum, row) => sum + Number(row.spend_minor ?? 0),
        0,
      );
      const remainingBudget = Number(campaign.budget_minor) - spent;
      if (!Number.isSafeInteger(remainingBudget) || remainingBudget <= 0) {
        await admin
          .from("campaigns")
          .update({
            status: "completed",
            pause_reason: "budget_exhausted",
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id)
          .eq("status", "paused");
        continue;
      }
      // Avoid repeatedly calling the reservation RPC when the wallet cannot
      // leave the required minimum unreserved balance.
      if (available - remainingBudget < threshold) continue;

      const requestId = randomUUID();
      const { error: reserveError } = await admin.rpc("kaliza_reserve_campaign_resume", {
        p_user_id: business.owner_id,
        p_business_id: business.id,
        p_campaign_id: campaign.id,
        p_request_id: requestId,
        p_budget_minor: remainingBudget,
      });
      if (reserveError) continue;
      available -= remainingBudget;

      try {
        await runMetaTool(
          "meta_ads_set_campaign_status",
          {
            accountId: centralMetaAccountId(),
            campaignId: campaign.provider_campaign_id,
            status: "ACTIVE",
          },
          "campaign:" + campaign.id + ":low-balance-resume:" + requestId,
        );
        const { data: resumedCampaign, error: updateError } = await admin
          .from("campaigns")
          .update({
            status: "active",
            pause_reason: null,
            manually_paused: false,
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaign.id)
          .eq("status", "paused")
          .eq("pause_reason", "low_balance")
          .select("id")
          .maybeSingle();
        if (updateError || !resumedCampaign)
          throw new Error("Meta resumed the campaign but Kaliza could not persist its state.");
        resumed++;
        await notifyKalizaUser({
          admin,
          userId: campaign.created_by,
          businessId: business.id,
          category: "campaign",
          title: "Campaign resumed",
          body: "Your advertising balance is back above the minimum. This campaign was resumed with its remaining budget re-reserved.",
          idempotencyKey: "campaign:" + campaign.id + ":low-balance-resumed:" + requestId,
        });
      } catch (error) {
        let providerPauseConfirmed = false;
        try {
          await runMetaTool(
            "meta_ads_set_campaign_status",
            {
              accountId: centralMetaAccountId(),
              campaignId: campaign.provider_campaign_id,
              status: "PAUSED",
            },
            "campaign:" + campaign.id + ":low-balance-resume-rollback:" + requestId,
          );
          providerPauseConfirmed = true;
        } catch (rollbackError) {
          console.error("Low-balance resume rollback needs reconciliation", campaign.id, rollbackError);
        }

        if (providerPauseConfirmed) {
          const { error: releaseError } = await admin.rpc("kaliza_release_campaign_reservation", {
            p_campaign_id: campaign.id,
            p_reason: "Automatic low-balance resume rolled back; unused reservation released",
          });
          if (releaseError) providerPauseConfirmed = false;
          else available += remainingBudget;
        }
        if (!providerPauseConfirmed) {
          needsAttention++;
          await admin
            .from("campaigns")
            .update({
              pause_reason: "provider_pause_pending",
              provider_data: {
                ...(campaign.provider_data && typeof campaign.provider_data === "object"
                  ? campaign.provider_data
                  : {}),
                pendingPauseReason: "low_balance",
              },
              updated_at: new Date().toISOString(),
            })
            .eq("id", campaign.id);
          await admin
            .from("businesses")
            .update({ marketing_status: "provider_pause_pending", updated_at: new Date().toISOString() })
            .eq("id", business.id);
          marketingStatus = "provider_pause_pending";
          console.error("Automatic low-balance campaign resume failed", campaign.id, error);
          break;
        }
        console.error("Automatic low-balance campaign resume failed", campaign.id, error);
      }
    }
  }

  return { paused, resumed, needsAttention, skipped: false as const };
}
