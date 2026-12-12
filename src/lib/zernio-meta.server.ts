import { randomUUID } from "node:crypto";
import { ZernioV2Error } from "@zernio/node";
import { getAdminClient } from "./supabase-admin.server";
import { getZernioClient } from "./zernio.server";

const META_ACCOUNT_AUTO = "__KALIZA_AUTO_META_ACCOUNT__";
const META_PAGE_AUTO = "__KALIZA_AUTO_META_PAGE__";

export class ZernioRunError extends Error {
  kind: string;
  constructor(kind: string, message: string) { super(message); this.name = "ZernioRunError"; this.kind = kind; }
}
export function isZernioOutcomeUnknown(error: unknown) {
  return error instanceof ZernioRunError && error.kind === "outcome_unknown";
}
export function centralMetaAccountId() { return META_ACCOUNT_AUTO; }
export function centralMetaPageId() { return META_PAGE_AUTO; }

async function centralConfig() {
  const { data, error } = await getAdminClient().from("platform_config")
    .select("zernio_system_profile_id,zernio_system_meta_ad_account_id,zernio_system_facebook_page_id,meta_currency_minor_unit_factor")
    .eq("id", true).single();
  if (error || !data) throw new Error("Kaliza could not load the central Zernio Meta configuration.");
  return data;
}

function idempotencyHeaders(key?: string) {
  return { "idempotency-key": key ?? randomUUID() };
}
function valueString(input: Record<string, unknown>, key: string) {
  return typeof input[key] === "string" ? input[key] as string : "";
}
function nested(input: Record<string, unknown>, key: string) {
  const value = input[key];
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}
function normalizeGoal(objective: string) {
  if (objective === "OUTCOME_TRAFFIC") return "traffic";
  if (objective === "OUTCOME_ENGAGEMENT") return "engagement";
  if (objective === "OUTCOME_AWARENESS") return "awareness";
  return "traffic";
}
function isoDate(value: unknown) {
  return typeof value === "string" ? value.slice(0, 10) : undefined;
}
function mapMetricsRows(value: unknown) {
  const rows = Array.isArray(value) ? value : [];
  return rows.map((item) => {
    const row = item as Record<string, unknown>;
    const spend = Number(row["spend"] ?? 0);
    return {
      campaign_id: row["campaignId"] ?? row["campaign_id"],
      campaign_name: row["campaignName"] ?? row["campaign_name"],
      impressions: row["impressions"] ?? 0,
      reach: row["reach"] ?? 0,
      clicks: row["clicks"] ?? 0,
      spend: spend,
      frequency: row["frequency"] ?? 0,
      date_start: row["date"] ?? row["dateStart"] ?? row["date_start"],
      date_stop: row["date"] ?? row["dateStop"] ?? row["date_stop"],
      actions: Array.isArray(row["actions"]) ? row["actions"] : [],
    };
  });
}

/**
 * Compatibility boundary for the existing Kaliza campaign wallet and monitoring
 * workflows. Provider operations are implemented with the official Zernio v2 SDK.
 */
export async function runMetaTool(
  tool: string,
  input: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<Record<string, unknown>> {
  const api = getZernioClient().v2;
  const config = await centralConfig();
  const accountId = input["accountId"] === META_ACCOUNT_AUTO
    ? String(config.zernio_system_meta_ad_account_id ?? "")
    : valueString(input, "accountId");
  const pageId = input["pageId"] === META_PAGE_AUTO
    ? String(config.zernio_system_facebook_page_id ?? "")
    : valueString(input, "pageId");
  if (!accountId) throw new Error("Configure Kaliza's central Zernio Meta ad account in Admin before campaign execution.");

  try {
    switch (tool) {
      case "meta_ads_get_account": {
        const result = await api.ads.getAdAccount({ path: { adAccountId: accountId } });
        const row = result as unknown as Record<string, unknown>;
        return { ...row, account_status: row["status"] === "active" ? 1 : row["status"] === "paused" ? 2 : row["account_status"] };
      }
      case "meta_ads_create_campaign": {
        const budgetMinor = Number(input["lifetimeBudgetMinorUnits"] ?? 0);
        const factor = Number(config.meta_currency_minor_unit_factor ?? 100);
        const result = await api.ads.createAdAccountCampaign({
          path: { adAccountId: accountId },
          headers: idempotencyHeaders(idempotencyKey),
          body: {
            name: valueString(input, "name"),
            goal: normalizeGoal(valueString(input, "objective")),
            buyingType: "AUCTION",
            specialAdCategories: [],
            ...(budgetMinor > 0 ? { budgetAmount: budgetMinor / factor, budgetType: "lifetime" as const } : {}),
            status: "PAUSED",
          },
        });
        return { ...(result as unknown as Record<string, unknown>), id: result.campaignId, campaignId: result.campaignId };
      }
      case "meta_ads_create_ad_set": {
        const targeting = nested(input, "targeting");
        const geo = nested(targeting, "geo_locations");
        const countries = Array.isArray(geo["countries"]) ? geo["countries"].filter((v): v is string => typeof v === "string") : [];
        const result = await api.ads.createAdSet({
          headers: idempotencyHeaders(idempotencyKey),
          body: {
            name: valueString(input, "name"),
            campaignId: valueString(input, "campaignId"),
            status: "PAUSED",
            ...(isoDate(input["startsAt"]) ? { startDate: isoDate(input["startsAt"]) } : {}),
            ...(isoDate(input["endsAt"]) ? { endDate: isoDate(input["endsAt"]) } : {}),
            targeting: {
              countries,
              ageMin: Number(targeting["age_min"] ?? 18),
              ageMax: Number(targeting["age_max"] ?? 65),
              placements: { publisherPlatforms: ["facebook", "instagram"] },
            },
          },
        });
        return { ...(result as unknown as Record<string, unknown>), id: result.adSetId, adSetId: result.adSetId };
      }
      case "meta_ads_create_ad_creative": {
        const content = nested(input, "content");
        const result = await api.ads.createAdAccountCreative({
          path: { adAccountId: accountId },
          headers: idempotencyHeaders(idempotencyKey),
          body: {
            headline: valueString(content, "headline"),
            body: valueString(content, "message"),
            linkUrl: valueString(content, "link"),
            callToAction: String(nested(content, "callToAction")["type"] ?? "LEARN_MORE"),
            callToActionLink: valueString(nested(content, "callToAction"), "link"),
            imageUrl: valueString(content, "imageUrl"),
            multiAdvertiser: "OPT_OUT",
          },
        });
        return { ...(result as unknown as Record<string, unknown>), id: result.creativeId, creativeId: result.creativeId };
      }
      case "meta_ads_create_ad": {
        if (!pageId) throw new Error("Configure Kaliza's central Facebook Page in Admin before campaign execution.");
        const result = await api.ads.createAdAccountAd({
          path: { adAccountId: accountId },
          headers: idempotencyHeaders(idempotencyKey),
          body: {
            name: valueString(input, "name"),
            adSetId: valueString(input, "adSetId"),
            pageId,
            status: "PAUSED",
            // v2 creates the ad and its creative in one operation.
            headline: valueString(input, "headline"),
            body: valueString(input, "primaryText"),
            linkUrl: valueString(input, "destinationUrl"),
            imageUrl: valueString(input, "imageUrl"),
            callToAction: valueString(input, "callToAction") || "LEARN_MORE",
          },
        });
        return { ...(result as unknown as Record<string, unknown>), id: result.adId, adId: result.adId };
      }
      case "meta_ads_set_ad_status": {
        const result = await api.ads.updateAd({
          path: { adId: valueString(input, "adId") },
          body: { status: valueString(input, "status").toLowerCase() as "active" | "paused" },
        });
        return result as unknown as Record<string, unknown>;
      }
      case "meta_ads_set_ad_set_status": {
        const result = await api.ads.updateAdSet({
          path: { adSetId: valueString(input, "adSetId") },
          body: { status: valueString(input, "status").toLowerCase() as "active" | "paused" },
        });
        return result as unknown as Record<string, unknown>;
      }
      case "meta_ads_set_campaign_status": {
        const result = await api.ads.updateCampaign({
          path: { campaignId: valueString(input, "campaignId") },
          body: { status: valueString(input, "status").toLowerCase() as "active" | "paused" },
        });
        return result as unknown as Record<string, unknown>;
      }
      case "meta_ads_get_campaign": {
        const result = await api.ads.getCampaign({ path: { campaignId: valueString(input, "campaignId") } });
        return { ...(result as unknown as Record<string, unknown>), id: result.campaignId, campaignId: result.campaignId };
      }
      case "meta_ads_list_campaigns": {
        const result = await api.ads.listAdAccountCampaigns({
          path: { adAccountId: accountId },
          query: { limit: Math.max(1, Math.min(100, Number(input["limit"] ?? 100))) },
        });
        const campaigns = (result.data ?? []).map((item) => ({ ...item, id: item.campaignId, campaign_id: item.campaignId }));
        return { ...(result as unknown as Record<string, unknown>), campaigns };
      }
      case "meta_ads_get_insights": {
        const query = nested(input, "query");
        const dateRange = nested(query, "dateRange");
        const to = new Date();
        const from = new Date(to.getTime() - 29 * 24 * 60 * 60 * 1000);
        const campaignsResult = await api.ads.listAdAccountCampaigns({
          path: { adAccountId: accountId },
          query: { limit: 100 },
        });
        const campaignIds = (campaignsResult.data ?? [])
          .map((item) => item.campaignId)
          .filter((value): value is string => typeof value === "string")
          .slice(0, 100);
        if (!campaignIds.length) return { rows: [], after: null, datePreset: dateRange["preset"] ?? null };
        const result = await api.metrics.getCampaignMetrics({
          query: {
            campaignId: campaignIds.join(","),
            fromDate: from.toISOString().slice(0, 10),
            toDate: to.toISOString().slice(0, 10),
            metrics: "spend,impressions,reach,clicks,frequency",
            granularity: "day",
            limit: Math.max(1, Math.min(100, Number(input["limit"] ?? 100))),
            ...(valueString(input, "after") ? { cursor: valueString(input, "after") } : {}),
          },
        });
        return { rows: mapMetricsRows(result.data), after: result.pagination?.nextCursor ?? null, datePreset: dateRange["preset"] ?? null };
      }
      default:
        throw new Error(`Unsupported legacy Meta operation during Zernio migration: ${tool}`);
    }
  } catch (error) {
    if (error instanceof ZernioV2Error && (error.status === 0 || error.status >= 500 || error.accepted === true)) {
      throw new ZernioRunError("outcome_unknown", "Zernio could not confirm the outcome of this advertising operation. Keep the wallet reservation held and reconcile provider state before retrying.");
    }
    throw error;
  }
}
