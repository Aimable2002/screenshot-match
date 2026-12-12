import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "./admin.functions";

const inputSchema = z.object({ accessToken: z.string().min(20) });

type Row = Record<string, any>;
const asNumber = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const sum = (rows: Row[], key: string) => rows.reduce((total, row) => total + asNumber(row[key]), 0);

export const getAdminPortfolio = createServerFn({ method: "POST" })
  .inputValidator((value) => inputSchema.parse(value))
  .handler(async ({ data }) => {
    const { admin } = await requireAdmin(data.accessToken);
    const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    const sinceDate = since.slice(0, 10);
    const loadAllPages = async <T,>(
      fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
    ): Promise<T[]> => {
      const rows: T[] = [];
      const pageSize = 1000;
      for (let page = 0; page < 10000; page += 1) {
        const from = page * pageSize;
        const { data, error } = await fetchPage(from, from + pageSize - 1);
        if (error) { console.error("Admin portfolio query failed", error); throw new Error("Portfolio data could not be loaded. Please try again."); }
        const batch = data ?? [];
        rows.push(...batch);
        if (batch.length < pageSize) return rows;
      }
      throw new Error("Portfolio reporting exceeded the safe pagination window. Narrow the reporting period.");
    };
    const [businesses, tasks, usage, accounts, campaigns, performance, monitoring, subscriptions, creatives, payments, imageJobs] = await Promise.all([
      loadAllPages((from, to) => admin.from("businesses").select("id,owner_id,name,business_type,location,marketing_status,created_at,updated_at").order("created_at", { ascending: false }).range(from, to)),
      loadAllPages((from, to) => admin.from("agent_tasks").select("id,business_id,user_id,status,actual_credits,reserved_credits,provider_cost_usd,created_at,completed_at,paused_at").or(`created_at.gte.${since},status.in.(queued,processing,paused,needs_attention)`).order("created_at", { ascending: false }).range(from, to)),
      loadAllPages((from, to) => admin.from("ai_usage_events").select("id,business_id,user_id,provider_cost_usd,credits_charged,status,created_at,task_type").gte("created_at", since).range(from, to)),
      loadAllPages((from, to) => admin.from("ai_credit_accounts").select("user_id,daily_credits_remaining,subscription_credits,purchased_credits,reserved_credits,debt_credits,updated_at").range(from, to)),
      loadAllPages((from, to) => admin.from("campaigns").select("id,business_id,name,status,created_at,last_synced_at,currency,budget_minor,reserved_minor,manually_paused").order("created_at", { ascending: false }).range(from, to)),
      loadAllPages((from, to) => admin.from("campaign_performance").select("business_id,campaign_id,date,impressions,reach,clicks,landing_page_views,spend_minor,results,result_type,cpc_minor").gte("date", sinceDate).range(from, to)),
      loadAllPages((from, to) => admin.from("campaign_monitoring_runs").select("business_id,campaign_id,status,decision,action_taken,approval_status,provider_cost_usd,scheduled_at,completed_at").gte("created_at", since).range(from, to)),
      loadAllPages((from, to) => admin.from("subscriptions").select("user_id,status,amount_minor,currency,currency_precision,current_period_end,plan_snapshot,subscription_plans(name)").in("status", ["active", "trialing", "past_due"]).range(from, to)),
      loadAllPages((from, to) => admin.from("business_creatives").select("business_id,media_type,status,created_at").gte("created_at", since).range(from, to)),
      loadAllPages((from, to) => admin.from("payment_intents").select("purpose,status,amount_minor,fee_minor,currency,currency_precision,created_at").eq("status", "succeeded").gte("created_at", since).range(from, to)),
      loadAllPages((from, to) => admin.from("image_generation_jobs").select("business_id,source_creative_id,status,created_at").gte("created_at", since).range(from, to)),
    ]) as [Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[]];


    const groupByBusiness = (rows: Row[]) => {
      const grouped = new Map<string, Row[]>();
      for (const row of rows) {
        const businessId = String(row["business_id"] ?? "");
        if (!businessId) continue;
        const list = grouped.get(businessId) ?? [];
        list.push(row);
        grouped.set(businessId, list);
      }
      return grouped;
    };
    const tasksByBusiness = groupByBusiness(tasks);
    const campaignsByBusiness = groupByBusiness(campaigns);
    const performanceByBusiness = groupByBusiness(performance);
    const usageByBusiness = groupByBusiness(usage);
    const monitoringByBusiness = groupByBusiness(monitoring);
    const creativesByBusiness = groupByBusiness(creatives);
    const imageJobsByBusiness = groupByBusiness(imageJobs);
    const businessIdsByOwner = new Map<string, string[]>();
    for (const business of businesses) {
      const ids = businessIdsByOwner.get(business["owner_id"]) ?? [];
      ids.push(business["id"]);
      businessIdsByOwner.set(business["owner_id"], ids);
    }
    const ownerTaskStats = new Map<string, { outstanding: number; averageCredits: number | null; sampleCount: number; projectedCredits: number | null }>();
    for (const [ownerId, businessIds] of businessIdsByOwner) {
      const ownerTasks = businessIds.flatMap((id) => tasksByBusiness.get(id) ?? []);
      const outstanding = ownerTasks.filter((row) => ["queued", "processing", "paused", "needs_attention"].includes(String(row["status"]).toLowerCase()));
      const completedWithUsage = ownerTasks.filter((row) => row["status"] === "completed" && asNumber(row["actual_credits"]) > 0);
      const averageCredits = completedWithUsage.length
        ? completedWithUsage.reduce((total, row) => total + asNumber(row["actual_credits"]), 0) / completedWithUsage.length
        : null;
      ownerTaskStats.set(ownerId, {
        outstanding: outstanding.length,
        averageCredits,
        sampleCount: completedWithUsage.length,
        projectedCredits: outstanding.length === 0 ? 0 : averageCredits === null ? null : Math.ceil(averageCredits * outstanding.length),
      });
    }
    const currentDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const accountByUser = new Map(accounts.map((row) => [row["user_id"], row]));
    const activeSubscriptions = subscriptions.filter((row) => row["status"] === "active" || row["status"] === "trialing");
    const subscriptionUsers = new Set(activeSubscriptions.map((row) => row["user_id"]));
    const activePlanByUser = new Map(activeSubscriptions.map((row) => {
      const relation = row["subscription_plans"];
      const plan = Array.isArray(relation) ? relation[0] : relation;
      const snapshotName = row["plan_snapshot"] && typeof row["plan_snapshot"] === "object" ? (row["plan_snapshot"] as Record<string, unknown>)["name"] : null;
      return [row["user_id"], typeof snapshotName === "string" ? snapshotName : typeof plan?.name === "string" ? plan.name : "Paid"] as const;
    }));
    const businessReports = businesses.map((business) => {
      const businessTasks = tasksByBusiness.get(business["id"]) ?? [];
      const completed = businessTasks.filter((row) => row["status"] === "completed").length;
      const failed = businessTasks.filter((row) => row["status"] === "failed").length;
      const paused = businessTasks.filter((row) => row["status"] === "paused").length;
      const queued = businessTasks.filter((row) => row["status"] === "queued").length;
      const processing = businessTasks.filter((row) => row["status"] === "processing").length;
      const needsAttention = businessTasks.filter((row) => row["status"] === "needs_attention").length;
      const terminal = completed + failed;
      const completedWithTiming = businessTasks.filter((row) => row["status"] === "completed" && row["completed_at"] && new Date(row["completed_at"]).getTime() >= new Date(row["created_at"]).getTime());
      const averageCompletionMinutes = completedWithTiming.length
        ? completedWithTiming.reduce((total, row) => total + (new Date(row["completed_at"]).getTime() - new Date(row["created_at"]).getTime()) / 60000, 0) / completedWithTiming.length
        : null;
      const completedWithProviderCost = businessTasks.filter((row) => row["status"] === "completed" && asNumber(row["provider_cost_usd"]) > 0);
      const averageProviderCostPerCompletedTaskUsd = completedWithProviderCost.length
        ? completedWithProviderCost.reduce((total, row) => total + asNumber(row["provider_cost_usd"]), 0) / completedWithProviderCost.length
        : null;
      const activeTasks = businessTasks.filter((row) => ["queued", "processing", "paused", "needs_attention"].includes(String(row["status"]).toLowerCase()));
      // AI credits are shared at account level; ownerTaskStats includes all of the owner's businesses.
      const ownerTaskSummary = ownerTaskStats.get(business["owner_id"]) ?? { outstanding: 0, averageCredits: null, sampleCount: 0, projectedCredits: null };
      const averageCompletedTaskCredits = ownerTaskSummary.averageCredits;
      const averageCompletedTaskSamples = ownerTaskSummary.sampleCount;
      const ownerOutstandingTasksCount = ownerTaskSummary.outstanding;
      const businessCampaigns = campaignsByBusiness.get(business["id"]) ?? [];
      const businessPerformance = performanceByBusiness.get(business["id"]) ?? [];
      const businessUsage = usageByBusiness.get(business["id"]) ?? [];
      const businessMonitoring = monitoringByBusiness.get(business["id"]) ?? [];
      const businessCreatives = creativesByBusiness.get(business["id"]) ?? [];
      const businessImageJobs = imageJobsByBusiness.get(business["id"]) ?? [];
      const ownerAccount = accountByUser.get(business["owner_id"]);
      const remainingCredits = ownerAccount
        ? asNumber(ownerAccount["daily_credits_remaining"]) + asNumber(ownerAccount["subscription_credits"]) + asNumber(ownerAccount["purchased_credits"]) - asNumber(ownerAccount["reserved_credits"]) - asNumber(ownerAccount["debt_credits"])
        : null;
      const projectedCreditsToFinish = ownerTaskSummary.projectedCredits === null
        ? null
        : Math.max(0, ownerTaskSummary.projectedCredits - asNumber(ownerAccount?.["reserved_credits"]));
      const totals = (rows: Row[]) => ({
        impressions: sum(rows, "impressions"),
        reach: sum(rows, "reach"),
        clicks: sum(rows, "clicks"),
        landingPageViews: sum(rows, "landing_page_views"),
        spendMinor: sum(rows, "spend_minor"),
        results: sum(rows, "results"),
      });
      const current = totals(businessPerformance.filter((row) => row["date"] >= currentDate));
      const previous = totals(businessPerformance.filter((row) => row["date"] < currentDate));
      const dailyMap = new Map<string, { date: string; clicks: number; impressions: number }>();
      for (const row of businessPerformance) {
        const date = String(row["date"]);
        const day = dailyMap.get(date) ?? { date, clicks: 0, impressions: 0 };
        day.clicks += asNumber(row["clicks"]);
        day.impressions += asNumber(row["impressions"]);
        dailyMap.set(date, day);
      }
      const dailyPerformance = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
      const resultTypes = [...new Set(businessPerformance.map((row) => String(row["result_type"] ?? "").trim()).filter(Boolean))];
      const campaignCurrencies = [...new Set(businessCampaigns.map((row) => String(row["currency"] ?? "").trim()).filter(Boolean))];
      const spendCurrency = campaignCurrencies.length === 1 ? campaignCurrencies[0] : campaignCurrencies.length > 1 ? "MULTIPLE" : null;
      const hasCurrent = current.clicks + current.impressions + current.spendMinor > 0;
      const hasPrevious = previous.clicks + previous.impressions + previous.spendMinor > 0;
      const outcomeMetric = resultTypes.length === 1 && current.results + previous.results > 0 ? "results" : "clicks";
      const currentOutcome = current[outcomeMetric];
      const previousOutcome = previous[outcomeMetric];
      const trend = !hasCurrent || !hasPrevious
        ? "insufficient_data"
        : currentOutcome > previousOutcome ? "improving"
        : currentOutcome < previousOutcome ? "declining" : "stable";
      const accountUsage = businessUsage;
      return {
        id: business["id"],
        ownerId: business["owner_id"],
        name: business["name"],
        businessType: business["business_type"],
        location: business["location"],
        marketingStatus: business["marketing_status"],
        createdAt: business["created_at"],
        isPaying: subscriptionUsers.has(business["owner_id"]),
        planName: activePlanByUser.get(business["owner_id"]) ?? null,
        credits: remainingCredits === null ? null : Math.max(0, remainingCredits),
        creditDebt: asNumber(ownerAccount?.["debt_credits"]),
        tasks: { total: businessTasks.length, completed, failed, paused, queued, processing, needsAttention, outstanding: activeTasks.length, accountOutstandingTasks: ownerOutstandingTasksCount, averageCompletedTaskCredits, averageCompletedTaskSamples, projectedCreditsToFinish, averageCompletionMinutes, averageProviderCostPerCompletedTaskUsd, completionRate: terminal ? completed / terminal : null, failureRate: terminal ? failed / terminal : null },
        campaigns: {
          total: businessCampaigns.length,
          active: businessCampaigns.filter((row) => ["active", "running", "published"].includes(String(row["status"]).toLowerCase())).length,
          paused: businessCampaigns.filter((row) => String(row["status"]).toLowerCase().includes("paused")).length,
          current: {
            ...current,
            spendMinor: spendCurrency === "MULTIPLE" ? null : current.spendMinor,
            ctrPercent: current.impressions > 0 ? (current.clicks / current.impressions) * 100 : null,
            cpcMinor: spendCurrency && spendCurrency !== "MULTIPLE" && current.clicks > 0 ? current.spendMinor / current.clicks : null,
          },
          previous: {
            ...previous,
            spendMinor: spendCurrency === "MULTIPLE" ? null : previous.spendMinor,
            ctrPercent: previous.impressions > 0 ? (previous.clicks / previous.impressions) * 100 : null,
            cpcMinor: spendCurrency && spendCurrency !== "MULTIPLE" && previous.clicks > 0 ? previous.spendMinor / previous.clicks : null,
          },
          resultType: resultTypes.length === 1 ? resultTypes[0] : null,
          trendMetric: outcomeMetric,
          resultTypesCount: resultTypes.length,
          spendCurrency,
          daily: dailyPerformance,
          trend,
          performanceDays: new Set(businessPerformance.map((row) => row["date"])).size,
        },
        ai: {
          providerCostUsd: sum(accountUsage, "provider_cost_usd") + sum(businessMonitoring, "provider_cost_usd"),
          creditsCharged: sum(accountUsage, "credits_charged"),
          events: accountUsage.length + businessMonitoring.length,
          costRecords: accountUsage.filter((row) => row["provider_cost_usd"] !== null && row["provider_cost_usd"] !== undefined).length + businessMonitoring.filter((row) => row["provider_cost_usd"] !== null && row["provider_cost_usd"] !== undefined).length,
        },
        creditSufficiency: remainingCredits === null || projectedCreditsToFinish === null ? "unknown" : asNumber(ownerAccount?.["debt_credits"]) > 0 || remainingCredits < projectedCreditsToFinish ? "at_risk" : "sufficient",
        creditSufficiencyReason: asNumber(ownerAccount?.["debt_credits"]) > 0 ? "outstanding_ai_debt" : remainingCredits !== null && projectedCreditsToFinish !== null && remainingCredits < projectedCreditsToFinish ? "forecast_exceeds_available_balance" : "within_available_balance",
        monitoring: { runs: businessMonitoring.length, pauses: businessMonitoring.filter((row) => row["action_taken"] === "paused").length, pendingApprovals: businessMonitoring.filter((row) => row["approval_status"] === "pending").length, approved: businessMonitoring.filter((row) => row["approval_status"] === "approved").length, rejected: businessMonitoring.filter((row) => row["approval_status"] === "rejected").length },
        creatives: { total: businessCreatives.length, images: businessCreatives.filter((row) => row["media_type"] === "image").length, videos: businessCreatives.filter((row) => row["media_type"] === "video").length, imageRevisions: businessImageJobs.filter((row) => row["source_creative_id"] !== null).length },
      };
    });

    const taskCompleted = tasks.filter((row) => row["status"] === "completed").length;
    const taskFailed = tasks.filter((row) => row["status"] === "failed").length;
    const taskPaused = tasks.filter((row) => row["status"] === "paused").length;
    const taskTerminal = taskCompleted + taskFailed;
    const completedWithTiming = tasks.filter((row) => row["status"] === "completed" && row["completed_at"] && new Date(row["completed_at"]).getTime() >= new Date(row["created_at"]).getTime());
    const averageCompletionMinutes = completedWithTiming.length
      ? completedWithTiming.reduce((total, row) => total + (new Date(row["completed_at"]).getTime() - new Date(row["created_at"]).getTime()) / 60000, 0) / completedWithTiming.length
      : null;
    const completedWithProviderCost = tasks.filter((row) => row["status"] === "completed" && asNumber(row["provider_cost_usd"]) > 0);
    const averageProviderCostPerCompletedTaskUsd = completedWithProviderCost.length
      ? completedWithProviderCost.reduce((total, row) => total + asNumber(row["provider_cost_usd"]), 0) / completedWithProviderCost.length
      : null;
    const accountsAtCreditRisk = new Set(businessReports.filter((row) => row.creditSufficiency === "at_risk").map((row) => row.ownerId)).size;
    const activeCampaigns = campaigns.filter((row) => ["active", "running", "published"].includes(String(row["status"]).toLowerCase())).length;
    const currentPerformance = performance.filter((row) => row["date"] >= currentDate);
    const currentTotals = {
      impressions: sum(currentPerformance, "impressions"),
      reach: sum(currentPerformance, "reach"),
      clicks: sum(currentPerformance, "clicks"),
      spendMinor: sum(currentPerformance, "spend_minor"),
      results: sum(currentPerformance, "results"),
    };
    const groupMoney = (rows: Row[], key: "amount_minor" | "fee_minor") => {
      const groups = new Map<string, { currency: string; precision: number; amountMinor: number }>();
      for (const row of rows) {
        const amountMinor = asNumber(row[key]);
        if (amountMinor <= 0) continue;
        const currency = String(row["currency"] ?? "UNK");
        const precision = asNumber(row["currency_precision"]);
        const groupKey = currency + ":" + precision;
        const current = groups.get(groupKey) ?? { currency, precision, amountMinor: 0 };
        current.amountMinor += amountMinor;
        groups.set(groupKey, current);
      }
      return [...groups.values()];
    };
    const serviceRevenue = groupMoney(payments.filter((row) => ["subscription", "ai_topup"].includes(String(row["purpose"]))), "amount_minor");
    const adManagementFees = groupMoney(payments.filter((row) => row["purpose"] === "ad_deposit"), "fee_minor");
    return {
      generatedAt: new Date().toISOString(),
      windowDays: 60,
      summary: {
        businesses: businesses.length,
        payingBusinesses: new Set(businessReports.filter((row) => row.isPaying).map((row) => row.id)).size,
        activeCampaigns,
        campaignsWithPerformanceData: new Set(performance.map((row) => row["campaign_id"])).size,
        taskCompleted,
        taskFailed,
        taskPaused,
        taskCompletionRate: taskTerminal ? taskCompleted / taskTerminal : null,
        taskFailureRate: taskTerminal ? taskFailed / taskTerminal : null,
        averageCompletionMinutes,
        averageProviderCostPerCompletedTaskUsd,
        providerCostUsd: sum(usage, "provider_cost_usd") + sum(monitoring, "provider_cost_usd"),
        providerCostRecords: usage.filter((row) => row["provider_cost_usd"] !== null && row["provider_cost_usd"] !== undefined).length + monitoring.filter((row) => row["provider_cost_usd"] !== null && row["provider_cost_usd"] !== undefined).length,
        usageEventCount: usage.length,
        creditsCharged: sum(usage, "credits_charged"),
        accountsAtCreditRisk,
        currentPerformance: currentTotals,
        improvingBusinesses: businessReports.filter((row) => row.campaigns.trend === "improving").length,
        decliningBusinesses: businessReports.filter((row) => row.campaigns.trend === "declining").length,
        stableBusinesses: businessReports.filter((row) => row.campaigns.trend === "stable").length,
        mixedBusinesses: businessReports.filter((row) => row.campaigns.trend === "mixed").length,
        insufficientCampaignData: businessReports.filter((row) => row.campaigns.trend === "insufficient_data").length,
      },
      finance: { serviceRevenue, adManagementFees },
      businesses: businessReports,
    };
  });
