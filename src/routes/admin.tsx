import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShellPage } from "@/components/app/app-shell";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AlertTriangle, Building2, Check, LoaderCircle, Save, ShieldCheck, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/supabase";
import { formatMoney } from "@/lib/finance";
import { AdminInsightsPanel } from "@/routes/admin.insights";
import { AdminPackagesPanel } from "@/routes/admin.packages";
import { assertAdminRouteAccess } from "@/lib/admin.functions";
import { StatusBadge } from "@/components/app/kit";
import { adminWithdrawalAction } from "@/lib/withdrawals.functions";
import { adminReconcilePaymentIntent } from "@/lib/payments.functions";
import { adminReconcileMetaCampaign } from "@/lib/campaigns.functions";
import {
  createAiCreditPackage,
  createSubscriptionPlan,
  setBillingItemActive,
  setSubscriptionPlanSharedIntelligence,
} from "@/lib/admin-billing.functions";
import { listOpenRouterImageModels, listOpenRouterVideoModels } from "@/lib/creatives.server";
import {
  getAdminOperations,
  getAdminPlatformConfig,
  listAdminUsers,
  updateAdminUserRole,
  savePlatformConfig,
  refreshIntelligencePatterns,
  listSuperclerkMetaConnections,
  createSuperclerkMetaConnectLink,
  createSuperclerkFacebookPageConnectLink,
  listSuperclerkFacebookPageConnections,
  saveSuperclerkFacebookPageConnection,
  saveSuperclerkMetaConnection,
  testSuperclerkMetaConnection,
} from "@/lib/admin.functions";

type ProviderUsageComponent = {
  component_type?: string;
  provider_model?: string;
  provider_cost_usd?: number | string | null;
  cost_source?: string;
};
function getUsageComponents(value: unknown): ProviderUsageComponent[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ProviderUsageComponent =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
}
function getRelatedBusinessName(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const first: unknown = value[0];
    if (first && typeof first === "object" && "name" in first) {
      const name = (first as { name?: unknown }).name;
      return typeof name === "string" ? name : undefined;
    }
    return undefined;
  }
  if (value && typeof value === "object" && "name" in value) {
    const name = (value as { name?: unknown }).name;
    return typeof name === "string" ? name : undefined;
  }
  return undefined;
}

function getUsageComponentsFromMetadata(value: unknown): ProviderUsageComponent[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return getUsageComponents((value as Record<string, unknown>)["usage_components"]);
}

type Config = {
  currency: string;
  currency_precision: number;
  marketing_fee_rate: number;
  min_deposit_minor: number;
  min_active_balance_minor: number;
  daily_free_ai_credits: number;
  ai_credit_value_usd: number;
  ai_retail_markup: number;
  subscription_credit_rollover_enabled: boolean;
  ai_memory_recent_facts_limit: number;
  ai_memory_semantic_matches: number;
  ai_memory_backfill_per_task: number;
  agent_max_tool_calls_per_task: number;
  agent_max_conversation_messages: number;
  agent_max_requests_per_business_per_hour: number;
  agent_max_concurrent_tasks_per_business: number;
  business_artifact_max_size_bytes: number;
  business_artifact_max_text_chars: number;
  business_artifact_embedding_max_chars: number;
  business_memory_retention_days: number;
  ai_max_reservation_credits: number;
  ai_task_max_tokens: number;
  server_timezone: string;
  agent_enabled: boolean;
  payments_enabled: boolean;
  meta_execution_enabled: boolean;
  superclerk_meta_connection_id: string | null;
  superclerk_facebook_page_connection_id: string | null;
  notifications_enabled: boolean;
  intelligence_enabled: boolean;
  intelligence_min_businesses: number;
  intelligence_min_campaign_days: number;
  intelligence_lookback_days: number;
  intelligence_pattern_ttl_days: number;
  learning_min_completed_experiments: number;
  learning_min_confidence: number;
  learning_pattern_ttl_days: number;
  campaign_default_duration_days: number;
  campaign_optimizer_default_lookback_days: number;
  campaign_optimizer_default_min_clicks: number;
  campaign_optimizer_default_max_frequency: number;
  campaign_optimizer_default_cooldown_hours: number;
  campaign_optimizer_default_min_results: number;
  meta_sync_interval_minutes: number;
  campaign_agent_monitor_interval_hours: number;
  meta_currency_minor_unit_factor: number;
  image_default_model: string | null;
  image_generation_max_reservation_credits: number;
  video_generation_max_reservation_credits: number;
  ai_artifact_max_reservation_credits: number;
  video_default_model: string | null;
  video_default_duration_seconds: number;
  video_default_resolution: string;
  video_default_aspect_ratio: string;
  video_generate_audio: boolean;
};

export const Route = createFileRoute("/admin")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
    await assertAdminRouteAccess({ data: { accessToken: data.session.access_token } });
  },
  head: () => ({
    meta: [
      { title: "Admin console — Kaliza" },
      { property: "og:title", content: "Admin control centre — Kaliza" },
      { property: "og:description", content: "Platform operations and configurable commercial policy." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "description", content: "Platform operations and configurable commercial policy." },
    ],
  }),
  component: () => <ShellPage title="Admin console"><AdminPage /></ShellPage>,
});

function AdminPage() {
  const qc = useQueryClient();
  const [activeSection, setActiveSection] = useState<"overview" | "packages" | "settings" | "operations">("overview");
  useEffect(() => {
    const syncSectionFromHash = () => {
      const hash = window.location.hash.replace(/^#/, "");
      if (hash === "admin-packages") setActiveSection("packages");
      else if (hash === "admin-portfolio") setActiveSection("overview");
      else if (hash.startsWith("admin-") && ["admin-advertising-wallet-policy", "admin-ai-credits-and-usage-pricing", "admin-business-memory-and-agent-limits", "admin-campaign-policy", "admin-creative-generation-limits", "admin-cross-business-intelligence-network", "admin-business-learning-engine", "admin-service-switches"].includes(hash)) setActiveSection("settings");
      else if (hash.startsWith("admin-")) setActiveSection("operations");
    };
    syncSectionFromHash();
    window.addEventListener("hashchange", syncSectionFromHash);
    return () => window.removeEventListener("hashchange", syncSectionFromHash);
  }, []);
  const [payoutReferences, setPayoutReferences] = useState<Record<string, string>>({});
  const [withdrawalNotes, setWithdrawalNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planPrice, setPlanPrice] = useState("");
  const [planCredits, setPlanCredits] = useState("100");
  const [planPeriod, setPlanPeriod] = useState<"monthly" | "yearly">("monthly");
  const [planSharedIntelligence, setPlanSharedIntelligence] = useState(true);
  const [imageModel, setImageModel] = useState("");
  const [videoModel, setVideoModel] = useState("");
  const [videoDuration, setVideoDuration] = useState("5");
  const [videoResolution, setVideoResolution] = useState("720p");
  const [videoAspect, setVideoAspect] = useState("9:16");
  const [videoAudio, setVideoAudio] = useState(false);
  const [imageMaxCredits, setImageMaxCredits] = useState("50");
  const [videoMaxCredits, setVideoMaxCredits] = useState("100");
  const [artifactMaxCredits, setArtifactMaxCredits] = useState("50");
  const [packageCode, setPackageCode] = useState("");
  const [packageName, setPackageName] = useState("");
  const [packagePrice, setPackagePrice] = useState("");
  const [packageCredits, setPackageCredits] = useState("100");
  const access = useQuery({
    queryKey: ["admin-access"],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return false;
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", auth.user.id);
      if (error) throw error;
      return (data ?? []).some((item) => item.role === "admin");
    },
  });
  const config = useQuery({
    queryKey: ["admin-platform-config"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return (await getAdminPlatformConfig({
        data: { accessToken: session.session.access_token },
      })) as Config;
    },
  });
  const metaConnections = useQuery({
    queryKey: ["admin-superclerk-meta-connections"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return listSuperclerkMetaConnections({ data: { accessToken: session.session.access_token } });
    },
    staleTime: 30_000,
  });
  const facebookPageConnections = useQuery({
    queryKey: ["admin-superclerk-facebook-page-connections"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return listSuperclerkFacebookPageConnections({ data: { accessToken: session.session.access_token } });
    },
    staleTime: 30_000,
  });
  useEffect(() => {
    const saved = config.data?.superclerk_facebook_page_connection_id;
    if (typeof saved === "string") setSelectedFacebookPageConnectionId(saved);
  }, [config.data?.superclerk_facebook_page_connection_id]);
  const imageModels = useQuery({
    queryKey: ["openrouter-image-models"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return listOpenRouterImageModels({ data: { accessToken: session.session.access_token } });
    },
    staleTime: 5 * 60 * 1000,
  });
  const videoModels = useQuery({
    queryKey: ["openrouter-video-models"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return listOpenRouterVideoModels({ data: { accessToken: session.session.access_token } });
    },
    staleTime: 5 * 60 * 1000,
  });
  const selectedVideoModel = videoModels.data?.find((model) => model.id === videoModel);
  const operations = useQuery({
    queryKey: ["admin-operations"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return getAdminOperations({ data: { accessToken: session.session.access_token } });
    },
    refetchInterval: 60000,
  });
  const users = useQuery({
    queryKey: ["admin-users"],
    enabled: access.data === true,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return listAdminUsers({ data: { accessToken: session.session.access_token } });
    },
  });
  const changeRole = useMutation({
    mutationFn: async (input: { targetUserId: string; role: "user" | "admin" }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return updateAdminUserRole({ data: { accessToken: session.session.access_token, ...input } });
    },
    onSuccess: async () => {
      setNotice("User role updated.");
      setErrorText(null);
      await qc.invalidateQueries({ queryKey: ["admin-users"] });
      await qc.invalidateQueries({ queryKey: ["admin-operations"] });
    },
    onError: (error) => {
      setErrorText(error instanceof Error ? error.message : "User role update failed.");
    },
  });

  const metrics = useQuery({
    queryKey: ["admin-overview"],
    enabled: access.data === true,
    queryFn: async () => {
      const [businesses, payments, withdrawals] = await Promise.all([
        supabase.from("businesses").select("id", { count: "exact", head: true }),
        supabase
          .from("payment_intents")
          .select("id", { count: "exact", head: true })
          .in("status", ["pending", "processing"]),
        supabase
          .from("withdrawal_requests")
          .select("id", { count: "exact", head: true })
          .in("status", ["requested", "reconciling", "approved", "processing"]),
      ]);
      if (businesses.error || payments.error || withdrawals.error)
        throw new Error("Platform overview could not be loaded.");
      return {
        businesses: businesses.count ?? 0,
        pendingPayments: payments.count ?? 0,
        pendingWithdrawals: withdrawals.count ?? 0,
      };
    },
  });

  const campaignReconcile = useMutation({
    mutationFn: async (campaignId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return adminReconcileMetaCampaign({
        data: { accessToken: session.session.access_token, campaignId },
      });
    },
    onSuccess: async (result) => {
      if (result.ok) {
        setNotice(result.message);
        setErrorText(null);
      } else {
        setNotice(null);
        setErrorText(result.message);
      }
      await qc.invalidateQueries({ queryKey: ["admin-operations"] });
    },
    onError: (error) => {
      setNotice(null);
      setErrorText(error instanceof Error ? error.message : "Meta campaign reconciliation failed.");
    },
  });

  const paymentReconcile = useMutation({
    mutationFn: async (paymentIntentId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return adminReconcilePaymentIntent({
        data: { accessToken: session.session.access_token, paymentIntentId },
      });
    },
    onSuccess: async (result) => {
      if (result.ok) {
        setNotice("Payment provider status verified and account allocation completed.");
        setErrorText(null);
      } else {
        setNotice(null);
        setErrorText(result.message);
      }
      await qc.invalidateQueries({ queryKey: ["admin-operations"] });
      await qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (error) => {
      setNotice(null);
      setErrorText(error instanceof Error ? error.message : "Payment reconciliation failed.");
    },
  });

  const withdrawalAction = useMutation({
    mutationFn: async (input: {
      id: string;
      action: "resolve" | "approve" | "processing" | "reject" | "paid";
    }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return adminWithdrawalAction({
        data: {
          accessToken: session.session.access_token,
          withdrawalId: input.id,
          action: input.action,
          note: withdrawalNotes[input.id] ?? "",
          payoutReference: payoutReferences[input.id] ?? "",
        },
      });
    },
    onSuccess: async () => {
      setNotice("Withdrawal state updated. The customer has been notified.");
      setErrorText(null);
      await qc.invalidateQueries({ queryKey: ["admin-operations"] });
      await qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (error) => {
      setNotice(null);
      setErrorText(error instanceof Error ? error.message : "Withdrawal action failed.");
    },
  });

  const billingItems = useQuery({
    queryKey: ["admin-billing-items"],
    enabled: access.data === true,
    queryFn: async () => {
      const [plans, packages] = await Promise.all([
        supabase
          .from("subscription_plans")
          .select(
            "id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,pricing_version,entitlements,active",
          )
          .order("sort_order"),
        supabase
          .from("ai_credit_packages")
          .select("id,code,name,description,price_minor,currency,currency_precision,credits,pricing_version,active")
          .order("sort_order"),
      ]);
      if (plans.error || packages.error) throw new Error("Billing catalogue could not be loaded.");
      return { plans: plans.data ?? [], packages: packages.data ?? [] };
    },
  });
  const createPlan = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || !config.data)
        throw new Error("Sign in and load platform currency settings.");
      const price = Number(planPrice),
        credits = Number(planCredits);
      if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(credits) || credits < 0)
        throw new Error("Enter a valid plan price and included credits.");
      return createSubscriptionPlan({
        data: {
          accessToken: session.session.access_token,
          code: planCode.trim().toLowerCase(),
          name: planName.trim(),
          priceMinor: Math.round(price * Math.pow(10, config.data.currency_precision)),
          currency: config.data.currency,
          currencyPrecision: config.data.currency_precision,
          billingPeriod: planPeriod,
          includedCredits: credits,
          sharedIntelligence: planSharedIntelligence,
        },
      });
    },
    onSuccess: async () => {
      setPlanCode("");
      setPlanName("");
      setPlanPrice("");
      setPlanSharedIntelligence(true);
      setNotice("Subscription plan created in Kaliza.");
      await qc.invalidateQueries({ queryKey: ["admin-billing-items"] });
    },
    onError: (error) =>
      setErrorText(error instanceof Error ? error.message : "Subscription plan creation failed."),
  });

  const updatePlanIntelligence = useMutation({
    mutationFn: async (input: { id: string; enabled: boolean }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return setSubscriptionPlanSharedIntelligence({
        data: { accessToken: session.session.access_token, ...input },
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["admin-billing-items"] });
      setNotice("Subscription plan intelligence entitlement updated.");
    },
    onError: (error) =>
      setErrorText(error instanceof Error ? error.message : "Plan entitlement update failed."),
  });

  const createPackage = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || !config.data)
        throw new Error("Sign in and load platform currency settings.");
      const price = Number(packagePrice),
        credits = Number(packageCredits);
      if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(credits) || credits <= 0)
        throw new Error("Enter a valid package price and credit amount.");
      return createAiCreditPackage({
        data: {
          accessToken: session.session.access_token,
          code: packageCode.trim().toLowerCase(),
          name: packageName.trim(),
          priceMinor: Math.round(price * Math.pow(10, config.data.currency_precision)),
          currency: config.data.currency,
          currencyPrecision: config.data.currency_precision,
          credits,
        },
      });
    },
    onSuccess: async () => {
      setPackageCode("");
      setPackageName("");
      setPackagePrice("");
      setNotice("AI credit package created.");
      await qc.invalidateQueries({ queryKey: ["admin-billing-items"] });
    },
    onError: (error) =>
      setErrorText(error instanceof Error ? error.message : "Credit package creation failed."),
  });

  const toggleBillingItem = useMutation({
    mutationFn: async (input: { id: string; kind: "plan" | "package"; active: boolean }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return setBillingItemActive({
        data: { accessToken: session.session.access_token, ...input },
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-billing-items"] }),
    onError: (error) =>
      setErrorText(error instanceof Error ? error.message : "Billing item update failed."),
  });

  const [feePercent, setFeePercent] = useState("2");
  const [minimumDeposit, setMinimumDeposit] = useState("10");
  const [minimumBalance, setMinimumBalance] = useState("10");
  const [dailyCredits, setDailyCredits] = useState("5");
  const [creditValue, setCreditValue] = useState("0.01");
  const [markup, setMarkup] = useState("3");
  const [maxReservation, setMaxReservation] = useState("50");
  const [maxTokens, setMaxTokens] = useState("1200");
  const [memoryRecentLimit, setMemoryRecentLimit] = useState("30");
  const [memorySemanticMatches, setMemorySemanticMatches] = useState("12");
  const [memoryBackfill, setMemoryBackfill] = useState("3");
  const [maxToolCalls, setMaxToolCalls] = useState("6");
  const [maxConversationMessages, setMaxConversationMessages] = useState("20");
  const [maxAgentRequestsPerHour, setMaxAgentRequestsPerHour] = useState("30");
  const [maxConcurrentAgentTasks, setMaxConcurrentAgentTasks] = useState("3");
  const [maxArtifactSize, setMaxArtifactSize] = useState(String(20 * 1024 * 1024));
  const [artifactTextChars, setArtifactTextChars] = useState("250000");
  const [artifactEmbeddingChars, setArtifactEmbeddingChars] = useState("30000");
  const [memoryRetentionDays, setMemoryRetentionDays] = useState("0");
  const [subscriptionRollover, setSubscriptionRollover] = useState(false);
  const [timezone, setTimezone] = useState("Africa/Kigali");
  const [campaignDays, setCampaignDays] = useState("7");
  const [optimizerLookback, setOptimizerLookback] = useState("7");
  const [optimizerMinClicks, setOptimizerMinClicks] = useState("30");
  const [optimizerMaxFrequency, setOptimizerMaxFrequency] = useState("4");
  const [optimizerCooldown, setOptimizerCooldown] = useState("12");
  const [optimizerMinResults, setOptimizerMinResults] = useState("1");
  const [metaFactor, setMetaFactor] = useState("100");
  const [metaSyncInterval, setMetaSyncInterval] = useState("15");
  const [campaignAgentMonitorHours, setCampaignAgentMonitorHours] = useState("6");
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [metaEnabled, setMetaEnabled] = useState(false);
  const [selectedMetaConnectionId, setSelectedMetaConnectionId] = useState("");
  const [metaConnectUrl, setMetaConnectUrl] = useState<string | null>(null);
  const [facebookPageConnectUrl, setFacebookPageConnectUrl] = useState<string | null>(null);
  const [selectedFacebookPageConnectionId, setSelectedFacebookPageConnectionId] = useState("");
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [intelligenceEnabled, setIntelligenceEnabled] = useState(false);
  const [intelligenceMinBusinesses, setIntelligenceMinBusinesses] = useState("5");
  const [intelligenceMinDays, setIntelligenceMinDays] = useState("7");
  const [intelligenceLookback, setIntelligenceLookback] = useState("90");
  const [intelligenceTtl, setIntelligenceTtl] = useState("30");
  const [learningMinExperiments, setLearningMinExperiments] = useState("3");
  const [learningMinConfidence, setLearningMinConfidence] = useState("0.7");
  const [learningPatternTtl, setLearningPatternTtl] = useState("90");
  useEffect(() => {
    if (!config.data) return;
    const c = config.data;
    const factor = 10 ** c.currency_precision;
    setFeePercent(String(Number(c.marketing_fee_rate) * 100));
    setMinimumDeposit(String(Number(c.min_deposit_minor) / factor));
    setMinimumBalance(String(Number(c.min_active_balance_minor) / factor));
    setDailyCredits(String(c.daily_free_ai_credits));
    setCreditValue(String(c.ai_credit_value_usd));
    setMarkup(String(c.ai_retail_markup));
    setMaxReservation(String(c.ai_max_reservation_credits));
    setMaxTokens(String(c.ai_task_max_tokens));
    setMemoryRecentLimit(String(c.ai_memory_recent_facts_limit));
    setMemorySemanticMatches(String(c.ai_memory_semantic_matches));
    setMemoryBackfill(String(c.ai_memory_backfill_per_task));
    setMaxToolCalls(String(c.agent_max_tool_calls_per_task));
    setMaxConversationMessages(String(c.agent_max_conversation_messages));
    setMaxAgentRequestsPerHour(String(c.agent_max_requests_per_business_per_hour));
    setMaxConcurrentAgentTasks(String(c.agent_max_concurrent_tasks_per_business));
    setMaxArtifactSize(String(c.business_artifact_max_size_bytes));
    setArtifactTextChars(String(c.business_artifact_max_text_chars));
    setArtifactEmbeddingChars(String(c.business_artifact_embedding_max_chars));
    setMemoryRetentionDays(String(c.business_memory_retention_days));
    setSubscriptionRollover(c.subscription_credit_rollover_enabled);
    setTimezone(c.server_timezone);
    setCampaignDays(String(c.campaign_default_duration_days));
    setOptimizerLookback(String(c.campaign_optimizer_default_lookback_days));
    setOptimizerMinClicks(String(c.campaign_optimizer_default_min_clicks));
    setOptimizerMaxFrequency(String(c.campaign_optimizer_default_max_frequency));
    setOptimizerCooldown(String(c.campaign_optimizer_default_cooldown_hours));
    setOptimizerMinResults(String(c.campaign_optimizer_default_min_results));
    setMetaFactor(String(c.meta_currency_minor_unit_factor));
    setMetaSyncInterval(String(c.meta_sync_interval_minutes));
    setCampaignAgentMonitorHours(String(c.campaign_agent_monitor_interval_hours ?? 6));
    setImageModel(c.image_default_model ?? "");
    setVideoModel(c.video_default_model ?? "");
    setVideoDuration(String(c.video_default_duration_seconds));
    setVideoResolution(c.video_default_resolution);
    setVideoAspect(c.video_default_aspect_ratio);
    setVideoAudio(c.video_generate_audio);
    setImageMaxCredits(String(c.image_generation_max_reservation_credits));
    setVideoMaxCredits(String(c.video_generation_max_reservation_credits));
    setArtifactMaxCredits(String(c.ai_artifact_max_reservation_credits));
    setAgentEnabled(c.agent_enabled);
    setPaymentsEnabled(c.payments_enabled);
    setMetaEnabled(c.meta_execution_enabled);
    setSelectedMetaConnectionId(c.superclerk_meta_connection_id ?? "");
    setNotificationsEnabled(c.notifications_enabled);
    setIntelligenceEnabled(c.intelligence_enabled);
    setIntelligenceMinBusinesses(String(c.intelligence_min_businesses));
    setIntelligenceMinDays(String(c.intelligence_min_campaign_days));
    setIntelligenceLookback(String(c.intelligence_lookback_days));
    setIntelligenceTtl(String(c.intelligence_pattern_ttl_days));
    setLearningMinExperiments(String(c.learning_min_completed_experiments));
    setLearningMinConfidence(String(c.learning_min_confidence));
    setLearningPatternTtl(String(c.learning_pattern_ttl_days));
  }, [config.data]);

  const refreshPatterns = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return refreshIntelligencePatterns({ data: { accessToken: session.session.access_token } });
    },
    onSuccess: async (result) => {
      setNotice(`Refreshed ${result.refreshed} aggregate intelligence patterns.`);
      setErrorText(null);
      await qc.invalidateQueries({ queryKey: ["intelligence-cohort-patterns"] });
    },
    onError: (error) => {
      setNotice(null);
      setErrorText(error instanceof Error ? error.message : "Intelligence refresh failed.");
    },
  });

  const connectMetaMutation = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return createSuperclerkMetaConnectLink({ data: { accessToken: session.session.access_token } });
    },
    onSuccess: ({ url }) => setMetaConnectUrl(url),
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Could not start Meta connection."),
  });
  const connectFacebookPageMutation = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return createSuperclerkFacebookPageConnectLink({ data: { accessToken: session.session.access_token } });
    },
    onSuccess: ({ url }) => setFacebookPageConnectUrl(url),
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Could not start Facebook Page connection."),
  });
  const saveFacebookPageConnectionMutation = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return saveSuperclerkFacebookPageConnection({ data: { accessToken: session.session.access_token, connectionId: selectedFacebookPageConnectionId } });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["admin-platform-config"] });
      setNotice("Facebook Page connection saved.");
      setErrorText(null);
    },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Could not save Facebook Page connection."),
  });
  const saveMetaConnectionMutation = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return saveSuperclerkMetaConnection({
        data: {
          accessToken: session.session.access_token,
          connectionId: selectedMetaConnectionId.trim() || null,
        },
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["admin-platform-config"] });
      setNotice("Central Meta connection saved.");
      setErrorText(null);
    },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Could not save Meta connection."),
  });

  const testMetaConnectionMutation = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return testSuperclerkMetaConnection({ data: { accessToken: session.session.access_token } });
    },
    onSuccess: (result) => {
      setNotice(result.status === "healthy"
        ? "Superclerk Meta connection passed all live read-only checks."
        : `Superclerk Meta connection test: ${result.status}.`);
      setErrorText(null);
      void qc.invalidateQueries({ queryKey: ["admin-operations"] });
    },
    onError: (error) => {
      setNotice(null);
      setErrorText(error instanceof Error ? error.message : "Superclerk Meta connection test failed.");
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      const c = config.data;
      if (!c) throw new Error("Configuration is not loaded.");
      const fee = Number(feePercent),
        deposit = Number(minimumDeposit),
        balance = Number(minimumBalance);
      const daily = Number(dailyCredits),
        value = Number(creditValue),
        retail = Number(markup);
      const reservation = Number(maxReservation),
        tokens = Number(maxTokens);
      const memRecent = Number(memoryRecentLimit),
        memMatches = Number(memorySemanticMatches),
        memBackfill = Number(memoryBackfill),
        tools = Number(maxToolCalls),
        messages = Number(maxConversationMessages),
        agentRequests = Number(maxAgentRequestsPerHour),
        agentConcurrent = Number(maxConcurrentAgentTasks),
        artifactSize = Number(maxArtifactSize),
        artifactText = Number(artifactTextChars),
        artifactEmbedding = Number(artifactEmbeddingChars),
        retention = Number(memoryRetentionDays);
      const optLookback = Number(optimizerLookback),
        optClicks = Number(optimizerMinClicks),
        optFrequency = Number(optimizerMaxFrequency),
        optCooldown = Number(optimizerCooldown),
        optResults = Number(optimizerMinResults);
      const artifactMax = Number(artifactMaxCredits);
      const intelligenceBusinesses = Number(intelligenceMinBusinesses);
      const intelligenceDays = Number(intelligenceMinDays);
      const intelligenceWindow = Number(intelligenceLookback);
      const intelligenceExpiry = Number(intelligenceTtl);
      const learningSamples = Number(learningMinExperiments);
      const learningConfidence = Number(learningMinConfidence);
      const learningTtl = Number(learningPatternTtl);
      const days = Number(campaignDays),
        metaUnit = Number(metaFactor),
        imageMax = Number(imageMaxCredits),
        videoMax = Number(videoMaxCredits),
        videoSeconds = Number(videoDuration);
      if (!Number.isFinite(fee) || fee < 0 || fee >= 100)
        throw new Error("Marketing fee must be between 0 and 100 percent.");
      if (!Number.isFinite(deposit) || deposit <= 0 || !Number.isFinite(balance) || balance < 0)
        throw new Error("Deposit and balance thresholds are invalid.");
      if (!Number.isInteger(daily) || daily < 0)
        throw new Error("Daily free credits must be a non-negative whole number.");
      if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(retail) || retail < 1)
        throw new Error("Credit value must be positive and retail markup must be at least 1×.");
      if (
        !Number.isInteger(reservation) ||
        reservation < 1 ||
        !Number.isInteger(tokens) ||
        tokens < 128 ||
        tokens > 32000
      )
        throw new Error("AI reservation or maximum token limit is invalid.");
      if (
        !timezone.trim() ||
        !Number.isInteger(days) ||
        days < 1 ||
        days > 90 ||
        !Number.isInteger(metaUnit) ||
        metaUnit < 1
      )
        throw new Error("Timezone, campaign duration or Meta currency unit factor is invalid.");
      if (
        !Number.isInteger(memRecent) ||
        memRecent < 1 ||
        memRecent > 100 ||
        !Number.isInteger(memMatches) ||
        memMatches < 1 ||
        memMatches > 50 ||
        !Number.isInteger(memBackfill) ||
        memBackfill < 0 ||
        memBackfill > 10 ||
        !Number.isInteger(tools) ||
        tools < 1 ||
        tools > 12 ||
        !Number.isInteger(messages) ||
        messages < 5 ||
        messages > 100 ||
        !Number.isInteger(agentRequests) ||
        agentRequests < 1 ||
        agentRequests > 1000 ||
        !Number.isInteger(agentConcurrent) ||
        agentConcurrent < 1 ||
        agentConcurrent > 50 ||
        !Number.isInteger(artifactSize) ||
        artifactSize < 1048576 ||
        artifactSize > 20971520 ||
        !Number.isInteger(artifactText) ||
        artifactText < 1000 ||
        artifactText > 250000 ||
        !Number.isInteger(artifactEmbedding) ||
        artifactEmbedding < 1000 ||
        artifactEmbedding > 50000 ||
        !Number.isInteger(retention) ||
        retention < 0 ||
        retention > 3650
      )
        throw new Error("Agent and memory resource limits are invalid.");
      if (
        !Number.isInteger(optLookback) ||
        optLookback < 1 ||
        optLookback > 30 ||
        !Number.isInteger(optClicks) ||
        optClicks < 1 ||
        !Number.isFinite(optFrequency) ||
        optFrequency <= 1 ||
        !Number.isInteger(optCooldown) ||
        optCooldown < 1 ||
        optCooldown > 168 ||
        !Number.isInteger(optResults) ||
        optResults < 1
      )
        throw new Error("Campaign optimizer defaults are invalid.");
      if (
        !Number.isInteger(intelligenceBusinesses) || intelligenceBusinesses < 3 || intelligenceBusinesses > 1000 ||
        !Number.isInteger(intelligenceDays) || intelligenceDays < 1 || intelligenceDays > 365 ||
        !Number.isInteger(intelligenceWindow) || intelligenceWindow < 7 || intelligenceWindow > 730 ||
        !Number.isInteger(intelligenceExpiry) || intelligenceExpiry < 1 || intelligenceExpiry > 180
      )
        throw new Error("Cross-business intelligence thresholds are invalid.");
      if (
        !Number.isInteger(learningSamples) || learningSamples < 2 || learningSamples > 100 ||
        !Number.isFinite(learningConfidence) || learningConfidence < 0.5 || learningConfidence > 1 ||
        !Number.isInteger(learningTtl) || learningTtl < 7 || learningTtl > 730
      )
        throw new Error("Business learning thresholds are invalid.");
      if (
        !Number.isInteger(imageMax) ||
        imageMax < 1 ||
        !Number.isInteger(videoMax) ||
        videoMax < 1 ||
        !Number.isInteger(artifactMax) ||
        artifactMax < 1 ||
        !Number.isInteger(videoSeconds) ||
        videoSeconds < 1 ||
        videoSeconds > 300 ||
        !Number.isInteger(Number(metaSyncInterval)) ||
        Number(metaSyncInterval) < 5 ||
        Number(metaSyncInterval) > 1440 ||
        !Number.isInteger(Number(campaignAgentMonitorHours)) ||
        Number(campaignAgentMonitorHours) < 1 ||
        Number(campaignAgentMonitorHours) > 168
      )
        throw new Error("Image/video credit reservations or video duration are invalid.");
      if (
        imageModel.trim() &&
        imageModels.data?.length &&
        !imageModels.data.some((model) => model.id === imageModel)
      )
        throw new Error("Choose a currently available OpenRouter image model.");
      if (videoModel && !selectedVideoModel)
        throw new Error("Choose a currently available OpenRouter video model.");
      if (
        selectedVideoModel?.supported_durations?.length &&
        !selectedVideoModel.supported_durations.includes(Number(videoDuration))
      )
        throw new Error("Choose a duration supported by the selected video model.");
      if (
        selectedVideoModel?.supported_resolutions?.length &&
        !selectedVideoModel.supported_resolutions.includes(videoResolution)
      )
        throw new Error("Choose a resolution supported by the selected video model.");
      if (
        selectedVideoModel?.supported_aspect_ratios?.length &&
        !selectedVideoModel.supported_aspect_ratios.includes(videoAspect)
      )
        throw new Error("Choose an aspect ratio supported by the selected video model.");
      if (videoAudio && selectedVideoModel?.generate_audio !== true)
        throw new Error("The selected video model does not support generated audio.");
      const factor = 10 ** c.currency_precision;
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      await savePlatformConfig({
        data: {
          accessToken: session.session.access_token,
          marketing_fee_rate: fee / 100,
          min_deposit_minor: Math.round(deposit * factor),
          min_active_balance_minor: Math.round(balance * factor),
          daily_free_ai_credits: daily,
          ai_credit_value_usd: value,
          ai_retail_markup: retail,
          subscription_credit_rollover_enabled: subscriptionRollover,
          ai_memory_recent_facts_limit: memRecent,
          ai_memory_semantic_matches: memMatches,
          ai_memory_backfill_per_task: memBackfill,
          agent_max_tool_calls_per_task: tools,
          agent_max_conversation_messages: messages,
          agent_max_requests_per_business_per_hour: agentRequests,
          agent_max_concurrent_tasks_per_business: agentConcurrent,
          business_artifact_max_size_bytes: artifactSize,
          business_artifact_max_text_chars: artifactText,
          business_artifact_embedding_max_chars: artifactEmbedding,
          business_memory_retention_days: retention,
          ai_max_reservation_credits: reservation,
          ai_task_max_tokens: tokens,
          server_timezone: timezone.trim(),
          campaign_default_duration_days: days,
          campaign_optimizer_default_lookback_days: optLookback,
          campaign_optimizer_default_min_clicks: optClicks,
          campaign_optimizer_default_max_frequency: optFrequency,
          campaign_optimizer_default_cooldown_hours: optCooldown,
          campaign_optimizer_default_min_results: optResults,
          meta_sync_interval_minutes: Number(metaSyncInterval),
          campaign_agent_monitor_interval_hours: Number(campaignAgentMonitorHours),
          meta_currency_minor_unit_factor: metaUnit,
          image_default_model: imageModel.trim() || null,
          image_generation_max_reservation_credits: imageMax,
          video_generation_max_reservation_credits: videoMax,
          ai_artifact_max_reservation_credits: artifactMax,
          video_default_model: videoModel || null,
          video_default_duration_seconds: videoSeconds,
          video_default_resolution: videoResolution,
          video_default_aspect_ratio: videoAspect,
          video_generate_audio: videoAudio,
          agent_enabled: agentEnabled,
          payments_enabled: paymentsEnabled,
          meta_execution_enabled: metaEnabled,
          superclerk_meta_connection_id: selectedMetaConnectionId.trim() || null,
          notifications_enabled: notificationsEnabled,
          intelligence_enabled: intelligenceEnabled,
          intelligence_min_businesses: intelligenceBusinesses,
          intelligence_min_campaign_days: intelligenceDays,
          intelligence_lookback_days: intelligenceWindow,
          intelligence_pattern_ttl_days: intelligenceExpiry,
          learning_min_completed_experiments: learningSamples,
          learning_min_confidence: learningConfidence,
          learning_pattern_ttl_days: learningTtl,
        },
      });
    },
    onSuccess: async () => {
      setNotice("Platform configuration saved.");
      setErrorText(null);
      await qc.invalidateQueries({ queryKey: ["admin-platform-config"] });
    },
    onError: (error) => {
      setNotice(null);
      setErrorText(error instanceof Error ? error.message : "Save failed.");
    },
  });

  if (access.isLoading)
    return <p className="py-12 text-sm text-muted-foreground">Checking administrator access…</p>;
  if (access.isError)
    return (
      <p role="alert" className="py-12 text-sm text-destructive">
        Administrator access could not be verified.
      </p>
    );
  if (!access.data)
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <ShieldCheck className="mx-auto h-9 w-9 text-muted-foreground" />
        <h1 className="mt-4 text-2xl font-semibold">Administrator access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Access is checked against Supabase, not the browser interface.
        </p>
      </div>
    );

  return (
    <div className="admin-control-page mx-auto w-full max-w-7xl space-y-6">
      <nav aria-label="Admin console navigation" className="sticky top-0 z-20 -mx-4 flex gap-2 overflow-x-auto border-b border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:px-3">
        {([["overview", "Overview & intelligence"], ["packages", "Packages & billing"], ["settings", "Platform settings"], ["operations", "Operations"]] as const).map(([key, label]) => <Button key={key} type="button" size="sm" variant={activeSection === key ? "default" : "ghost"} aria-current={activeSection === key ? "page" : undefined} onClick={() => setActiveSection(key)}>{label}</Button>)}
      </nav>
      <section hidden={activeSection !== "overview"} id="admin-portfolio"><AdminInsightsPanel /></section>
      <section hidden={activeSection !== "packages"} id="admin-packages"><AdminPackagesPanel /></section>
      <header className="workspace-page-header">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          <ShieldCheck className="h-4 w-4" /> Platform administration
        </p>
        <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight">Control centre</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Commercial policy and operational switches. Provider secrets remain in the server
          environment, never in this page.
        </p>
        <p className="mt-3 text-xs text-muted-foreground">Use the console navigation above to switch between management areas.</p>
      </header>
      <section hidden={activeSection !== "overview"} className="grid gap-5 sm:grid-cols-3">
        <div className="border-b border-border/70 pb-5 sm:border-b-0 sm:border-r sm:pr-6">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <Building2 className="h-4 w-4" /> Businesses
          </div>
          <p className="num mt-3 text-4xl font-semibold">{metrics.data?.businesses ?? "—"}</p>
        </div>
        <div className="border-b border-border/70 pb-5 sm:border-b-0 sm:border-r sm:px-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <AlertTriangle className="h-4 w-4" /> Pending payments
          </div>
          <p className="num mt-3 text-4xl font-semibold">{metrics.data?.pendingPayments ?? "—"}</p>
        </div>
        <div className="pb-5 sm:pl-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <AlertTriangle className="h-4 w-4" /> Withdrawals to review
          </div>
          <p className="num mt-3 text-4xl font-semibold">
            {metrics.data?.pendingWithdrawals ?? "—"}
          </p>
        </div>
      </section>

      {config.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading platform configuration…</p>
      ) : config.isError || !config.data ? (
        <p role="alert" className="text-sm text-destructive">
          Platform configuration could not be loaded. Apply the database migrations first.
        </p>
      ) : (
        <>
          <section hidden={activeSection !== "settings"} id="admin-superclerk-meta-connections" className="mb-7 rounded-xl border border-primary/30 bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">Superclerk · Meta Ads connections</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                  Connect Kaliza's central Facebook and Instagram Ads account, view existing connections, and choose the one Kaliza should use.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => connectMetaMutation.mutate()} disabled={connectMetaMutation.isPending}>
                  {connectMetaMutation.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />}
                  Reconnect Meta permissions
                </Button>
                <Button variant="outline" onClick={() => connectFacebookPageMutation.mutate()} disabled={connectFacebookPageMutation.isPending}>
                  {connectFacebookPageMutation.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />}
                  Connect Facebook Page
                </Button>
                <Button variant="outline" onClick={() => void metaConnections.refetch()} disabled={metaConnections.isFetching}>
                  <RefreshCw className={`mr-2 h-4 w-4 ${metaConnections.isFetching ? "animate-spin" : ""}`} />
                  Refresh connections
                </Button>
              </div>
            </div>
            <div className="mt-5 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <div className="space-y-2">
                <Label htmlFor="superclerk-facebook-page-connection">Facebook Page connection</Label>
                <select id="superclerk-facebook-page-connection" value={selectedFacebookPageConnectionId}
                  onChange={(event) => setSelectedFacebookPageConnectionId(event.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  disabled={facebookPageConnections.isLoading || facebookPageConnections.isError}>
                  <option value="">Select a Facebook Page connection</option>
                  {(facebookPageConnections.data ?? []).map((connection) => (
                    <option key={connection.id} value={connection.id} disabled={connection.status !== "ready"}>
                      {connection.label} · {connection.id} · {connection.status}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {facebookPageConnections.isLoading ? "Loading Facebook Page connections…" :
                    facebookPageConnections.isError ? "Could not load Facebook Page connections. Refresh the list." :
                    (facebookPageConnections.data ?? []).length === 0 ? "No Facebook Page connection found. Connect one first." :
                    "Select the exact Facebook Page connection Kaliza should use. This is separate from Meta Ads."}
                </p>
              </div>
              <Button variant="outline" onClick={() => saveFacebookPageConnectionMutation.mutate()}
                disabled={!selectedFacebookPageConnectionId || saveFacebookPageConnectionMutation.isPending}>
                {saveFacebookPageConnectionMutation.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save Page connection
              </Button>
            </div>
            {facebookPageConnectUrl && (
              <div className="mt-3 rounded-md border p-3 text-sm">
                <p className="font-medium">Facebook Page authorization link</p>
                <a className="break-all text-primary underline" href={facebookPageConnectUrl} target="_blank" rel="noreferrer">Open Facebook Page authorization</a>
              </div>
            )}
            <div className="mt-5 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <div className="space-y-2">
                <Label htmlFor="superclerk-meta-connection">Central Meta Ads connection</Label>
                <select
                  id="superclerk-meta-connection"
                  value={selectedMetaConnectionId}
                  onChange={(event) => setSelectedMetaConnectionId(event.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  disabled={metaConnections.isLoading || metaConnections.isError}
                >
                  <option value="">Automatic (only when exactly one connection is ready)</option>
                  {(metaConnections.data ?? []).map((connection) => (
                    <option key={connection.id} value={connection.id} disabled={connection.status !== "ready"}>
                      {connection.label} · {connection.id} · {connection.status}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {metaConnections.isLoading ? "Loading connections from Superclerk…" : metaConnections.isError
                    ? "Could not load connections. Check the Superclerk API key and refresh."
                    : (metaConnections.data ?? []).length === 0
                      ? "No Meta Ads connections found. Use Connect Meta account to add one."
                      : "Choose the central Kaliza connection. Only ready connections can be selected."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => saveMetaConnectionMutation.mutate()} disabled={saveMetaConnectionMutation.isPending || metaConnections.isLoading || metaConnections.isError}>
                  {saveMetaConnectionMutation.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Save connection
                </Button>
                <Button variant="outline" onClick={() => testMetaConnectionMutation.mutate()} disabled={testMetaConnectionMutation.isPending || !config.data.superclerk_meta_connection_id}>
                  {testMetaConnectionMutation.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
                  {testMetaConnectionMutation.isPending ? "Testing live access…" : "Test selected connection"}
                </Button>
              </div>
            </div>
            {connectMetaMutation.isError && <p role="alert" className="mt-3 text-sm text-destructive">{connectMetaMutation.error instanceof Error ? connectMetaMutation.error.message : "Could not start Meta connection."}</p>}
            {saveMetaConnectionMutation.isError && <p role="alert" className="mt-3 text-sm text-destructive">{saveMetaConnectionMutation.error instanceof Error ? saveMetaConnectionMutation.error.message : "Could not save connection."}</p>}
            {testMetaConnectionMutation.isError && <p role="alert" className="mt-3 text-sm text-destructive">{testMetaConnectionMutation.error instanceof Error ? testMetaConnectionMutation.error.message : "Connection test failed."}</p>}
            {testMetaConnectionMutation.data && (
              <div className="mt-4 space-y-3 rounded-lg border border-border/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">Live connection test · {testMetaConnectionMutation.data.status}</p>
                  <span className="text-xs text-muted-foreground">{new Date(testMetaConnectionMutation.data.testedAt).toLocaleString()}</span>
                </div>
                {testMetaConnectionMutation.data.stages.map((stage) => (
                  <div key={stage.name} className="border-t border-border/60 pt-2">
                    <p className={stage.status === "passed" ? "text-sm text-success" : "text-sm text-destructive"}>
                      {stage.status === "passed" ? "✓" : "✕"} {stage.name}
                    </p>
                    {stage.error && <p className="mt-1 text-xs text-destructive">{stage.error}</p>}
                    {stage.result !== undefined && <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">{JSON.stringify(stage.result, null, 2).slice(0, 2400)}</pre>}
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">Read-only checks only. No campaigns, ads, budgets, or spending are created or changed.</p>
              </div>
            )}
            {metaConnectUrl && <p className="mt-3 text-sm"><a href={metaConnectUrl} target="_blank" rel="noreferrer" className="font-medium text-primary underline underline-offset-4">Open secure Meta connection</a><span className="ml-2 text-muted-foreground">Complete authorization in Meta, then refresh the connections list.</span></p>}
          </section>
          <section hidden={activeSection !== "settings"} id="admin-advertising-wallet-policy" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Advertising wallet policy</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                The marketing fee is deducted from the customer's gross deposit.
              </p>
            </div>
            <div className="grid gap-5 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="fee">Marketing fee (%)</Label>
                <Input
                  id="fee"
                  type="number"
                  min="0"
                  max="99.99"
                  step="0.01"
                  value={feePercent}
                  onChange={(e) => setFeePercent(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deposit">Minimum deposit ({config.data.currency})</Label>
                <Input
                  id="deposit"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={minimumDeposit}
                  onChange={(e) => setMinimumDeposit(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="balance">Minimum active balance ({config.data.currency})</Label>
                <Input
                  id="balance"
                  type="number"
                  min="0"
                  step="0.01"
                  value={minimumBalance}
                  onChange={(e) => setMinimumBalance(e.target.value)}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Currency precision: {config.data.currency_precision} decimal places · Meta minor-unit
              factor: {metaFactor}
            </p>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-ai-credits-and-usage-pricing" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">AI credits and usage pricing</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                OpenRouter Auto Router selects the model. Kaliza applies its retail markup to the
                actual usage cost returned by OpenRouter.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="daily">Daily free credits</Label>
                <Input
                  id="daily"
                  type="number"
                  min="0"
                  step="1"
                  value={dailyCredits}
                  onChange={(e) => setDailyCredits(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="credit-value">Value per credit (USD)</Label>
                <Input
                  id="credit-value"
                  type="number"
                  min="0.000001"
                  step="0.001"
                  value={creditValue}
                  onChange={(e) => setCreditValue(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="markup">Retail markup (×)</Label>
                <Input
                  id="markup"
                  type="number"
                  min="1"
                  step="0.1"
                  value={markup}
                  onChange={(e) => setMarkup(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reservation">Maximum reservation (credits)</Label>
                <Input
                  id="reservation"
                  type="number"
                  min="1"
                  step="1"
                  value={maxReservation}
                  onChange={(e) => setMaxReservation(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tokens">Maximum output tokens per task</Label>
                <Input
                  id="tokens"
                  type="number"
                  min="128"
                  max="32000"
                  step="1"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="timezone">Server reset timezone</Label>
                <Input
                  id="timezone"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                />
              </div>
            </div>
            <label className="flex items-center justify-between gap-4 border-y border-border/70 py-3 text-sm">
              <span>
                <span className="block font-medium">Subscription credit rollover</span>
                <span className="text-xs text-muted-foreground">
                  Carry unused subscription credits into the next billing period.
                </span>
              </span>
              <input
                type="checkbox"
                checked={subscriptionRollover}
                onChange={(e) => setSubscriptionRollover(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
            </label>
            <p className="text-xs text-muted-foreground">
              AI usage is charged from provider-reported costs multiplied by the retail markup.
              Requests without a confirmed provider cost are held for reconciliation. Daily reset uses this server timezone, never the browser
              timezone. Kaliza discovers and pins a compatible OpenRouter embedding model automatically
              so stored business memory remains in one consistent vector space.
            </p>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-business-memory-and-agent-limits" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Business memory and agent limits</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                These limits are applied server-side to each business workspace.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="memory-recent">Recent business facts</Label>
                <Input
                  id="memory-recent"
                  type="number"
                  min="1"
                  max="100"
                  value={memoryRecentLimit}
                  onChange={(e) => setMemoryRecentLimit(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="memory-matches">Semantic memory matches</Label>
                <Input
                  id="memory-matches"
                  type="number"
                  min="1"
                  max="50"
                  value={memorySemanticMatches}
                  onChange={(e) => setMemorySemanticMatches(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="memory-backfill">Memory backfill items per task</Label>
                <Input
                  id="memory-backfill"
                  type="number"
                  min="0"
                  max="10"
                  value={memoryBackfill}
                  onChange={(e) => setMemoryBackfill(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="agent-tools">Maximum tool calls per task</Label>
                <Input
                  id="agent-tools"
                  type="number"
                  min="1"
                  max="12"
                  value={maxToolCalls}
                  onChange={(e) => setMaxToolCalls(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="agent-messages">Maximum conversation messages</Label>
                <Input
                  id="agent-messages"
                  type="number"
                  min="5"
                  max="100"
                  value={maxConversationMessages}
                  onChange={(e) => setMaxConversationMessages(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="agent-requests-hour">Maximum agent requests per business per hour</Label>
                <Input id="agent-requests-hour" type="number" min="1" max="1000" value={maxAgentRequestsPerHour} onChange={(e) => setMaxAgentRequestsPerHour(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="agent-concurrent">Maximum concurrent agent tasks per business</Label>
                <Input id="agent-concurrent" type="number" min="1" max="50" value={maxConcurrentAgentTasks} onChange={(e) => setMaxConcurrentAgentTasks(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="artifact-size">Maximum artifact size (MB)</Label>
                <Input
                  id="artifact-size"
                  type="number"
                  min="1"
                  max="20"
                  value={String(Number(maxArtifactSize) / 1048576)}
                  onChange={(e) =>
                    setMaxArtifactSize(String(Math.round(Number(e.target.value) * 1048576)))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="artifact-text-chars">
                  Document extraction text limit (characters)
                </Label>
                <Input
                  id="artifact-text-chars"
                  type="number"
                  min="1000"
                  max="250000"
                  value={artifactTextChars}
                  onChange={(e) => setArtifactTextChars(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="artifact-embedding-chars">
                  Document embedding text limit (characters)
                </Label>
                <Input
                  id="artifact-embedding-chars"
                  type="number"
                  min="1000"
                  max="50000"
                  value={artifactEmbeddingChars}
                  onChange={(e) => setArtifactEmbeddingChars(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="memory-retention">Memory stale threshold (days, 0 disables)</Label>
                <Input
                  id="memory-retention"
                  type="number"
                  min="0"
                  max="3650"
                  value={memoryRetentionDays}
                  onChange={(e) => setMemoryRetentionDays(e.target.value)}
                />
              </div>
            </div>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-campaign-policy" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Campaign policy</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Campaign lifetime budgets are reserved before provider execution. Every new campaign
                is built paused, then activated only after its ad set, creative and ad exist.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="campaign-days">Default campaign duration (days)</Label>
                <Input
                  id="campaign-days"
                  type="number"
                  min="1"
                  max="90"
                  value={campaignDays}
                  onChange={(e) => setCampaignDays(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="meta-factor">Meta currency minor-unit factor</Label>
                <Input
                  id="meta-factor"
                  type="number"
                  min="1"
                  step="1"
                  value={metaFactor}
                  onChange={(e) => setMetaFactor(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="optimizer-lookback">Optimization lookback (days)</Label>
                <Input
                  id="optimizer-lookback"
                  type="number"
                  min="1"
                  max="30"
                  value={optimizerLookback}
                  onChange={(e) => setOptimizerLookback(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="optimizer-clicks">Minimum clicks before evaluation</Label>
                <Input
                  id="optimizer-clicks"
                  type="number"
                  min="1"
                  value={optimizerMinClicks}
                  onChange={(e) => setOptimizerMinClicks(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="optimizer-frequency">Maximum frequency threshold</Label>
                <Input
                  id="optimizer-frequency"
                  type="number"
                  min="1.1"
                  step="0.1"
                  value={optimizerMaxFrequency}
                  onChange={(e) => setOptimizerMaxFrequency(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="optimizer-cooldown">Optimization cooldown (hours)</Label>
                <Input
                  id="optimizer-cooldown"
                  type="number"
                  min="1"
                  max="168"
                  value={optimizerCooldown}
                  onChange={(e) => setOptimizerCooldown(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="optimizer-results">Minimum results threshold</Label>
                <Input
                  id="optimizer-results"
                  type="number"
                  min="1"
                  value={optimizerMinResults}
                  onChange={(e) => setOptimizerMinResults(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="campaign-agent-monitor-hours">AI campaign analysis interval (hours)</Label>
                <Input
                  id="campaign-agent-monitor-hours"
                  type="number"
                  min="1"
                  max="168"
                  value={campaignAgentMonitorHours}
                  onChange={(e) => setCampaignAgentMonitorHours(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">How often Kaliza's agent analyzes each running campaign for performance changes, learning and budget-protection interventions.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="meta-sync-interval">Meta reporting interval (minutes)</Label>
                <Input
                  id="meta-sync-interval"
                  type="number"
                  min="5"
                  max="1440"
                  value={metaSyncInterval}
                  onChange={(e) => setMetaSyncInterval(e.target.value)}
                />
              </div>
            </div>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-creative-generation-limits" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Creative generation limits</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                OpenRouter remains the generation provider. Only currently available video models
                can be selected.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="image-model">Default image model</Label>
                <select
                  id="image-model"
                  value={imageModel}
                  onChange={(e) => setImageModel(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">Select an image model</option>
                  {(imageModels.data ?? []).map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name ?? model.id}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="video-model">Default video model</Label>
                <select
                  id="video-model"
                  value={videoModel}
                  onChange={(e) => setVideoModel(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">No default video model</option>
                  {(videoModels.data ?? []).map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name ?? model.id}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="video-duration">Default video duration (seconds)</Label>
                {selectedVideoModel?.supported_durations?.length ? (
                  <select
                    id="video-duration"
                    value={videoDuration}
                    onChange={(e) => setVideoDuration(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {selectedVideoModel.supported_durations.map((duration) => (
                      <option key={duration} value={duration}>
                        {duration} seconds
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="video-duration"
                    type="number"
                    min="1"
                    max="300"
                    value={videoDuration}
                    onChange={(e) => setVideoDuration(e.target.value)}
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="video-resolution">Default video resolution</Label>
                {selectedVideoModel?.supported_resolutions?.length ? (
                  <select
                    id="video-resolution"
                    value={videoResolution}
                    onChange={(e) => setVideoResolution(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {selectedVideoModel.supported_resolutions.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="video-resolution"
                    value={videoResolution}
                    onChange={(e) => setVideoResolution(e.target.value)}
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="video-aspect">Default video aspect ratio</Label>
                {selectedVideoModel?.supported_aspect_ratios?.length ? (
                  <select
                    id="video-aspect"
                    value={videoAspect}
                    onChange={(e) => setVideoAspect(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {selectedVideoModel.supported_aspect_ratios.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="video-aspect"
                    value={videoAspect}
                    onChange={(e) => setVideoAspect(e.target.value)}
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="image-max">Image reservation maximum (credits)</Label>
                <Input
                  id="image-max"
                  type="number"
                  min="1"
                  value={imageMaxCredits}
                  onChange={(e) => setImageMaxCredits(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="video-max">Video reservation maximum (credits)</Label>
                <Input
                  id="video-max"
                  type="number"
                  min="1"
                  value={videoMaxCredits}
                  onChange={(e) => setVideoMaxCredits(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="artifact-max">Artifact reservation maximum (credits)</Label>
                <Input
                  id="artifact-max"
                  type="number"
                  min="1"
                  value={artifactMaxCredits}
                  onChange={(e) => setArtifactMaxCredits(e.target.value)}
                />
              </div>
            </div>
            <label className="flex items-center justify-between gap-4 border-y border-border/70 py-3 text-sm">
              <span>
                <span className="block font-medium">Generate video with audio</span>
                <span className="text-xs text-muted-foreground">
                  Enable audio only when the selected model supports it.
                </span>
              </span>
              <input
                type="checkbox"
                checked={videoAudio}
                disabled={selectedVideoModel?.generate_audio !== true}
                onChange={(e) => setVideoAudio(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
            </label>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-cross-business-intelligence-network" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Cross-business intelligence network</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                All eligible businesses contribute campaign-rate observations under the service data policy, regardless of plan. Shared output is aggregate-only and is published only after the minimum contributor threshold is met.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-2">
                <Label htmlFor="intelligence-min-businesses">Minimum contributing businesses</Label>
                <Input id="intelligence-min-businesses" type="number" min="3" max="1000" value={intelligenceMinBusinesses} onChange={(e) => setIntelligenceMinBusinesses(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="intelligence-min-days">Minimum campaign days per business</Label>
                <Input id="intelligence-min-days" type="number" min="1" max="365" value={intelligenceMinDays} onChange={(e) => setIntelligenceMinDays(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="intelligence-lookback">Evidence lookback (days)</Label>
                <Input id="intelligence-lookback" type="number" min="7" max="730" value={intelligenceLookback} onChange={(e) => setIntelligenceLookback(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="intelligence-ttl">Benchmark expiry (days)</Label>
                <Input id="intelligence-ttl" type="number" min="1" max="180" value={intelligenceTtl} onChange={(e) => setIntelligenceTtl(e.target.value)} />
              </div>
            </div>
            <label className="flex items-center justify-between gap-4 rounded-xl border border-border/70 px-4 py-3 text-sm">
              <span>
                <span className="block font-medium">Enable aggregate intelligence publishing</span>
                <span className="text-xs text-muted-foreground">Requires the Superclerk API key and a successful provider health check. Businesses remain excluded until they individually opt in.</span>
              </span>
              <input type="checkbox" checked={intelligenceEnabled} onChange={(e) => setIntelligenceEnabled(e.target.checked)} className="h-4 w-4 accent-primary" />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" disabled={refreshPatterns.isPending || !intelligenceEnabled} onClick={() => refreshPatterns.mutate()}>
                {refreshPatterns.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Refresh aggregate patterns
              </Button>
              <p className="text-xs text-muted-foreground">Source data stays tenant-scoped; this job publishes only cohort distributions.</p>
            </div>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-business-learning-engine" className="space-y-5 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Business learning engine</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Learning is private to each business. Repeated patterns appear only after enough completed experiments with sufficiently confident, recorded outcomes. Hypotheses and external research are not counted as observed results.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="learning-min-experiments">Minimum completed experiments</Label>
                <Input id="learning-min-experiments" type="number" min="2" max="100" value={learningMinExperiments} onChange={(e) => setLearningMinExperiments(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="learning-min-confidence">Minimum average confidence</Label>
                <Input id="learning-min-confidence" type="number" min="0.5" max="1" step="0.01" value={learningMinConfidence} onChange={(e) => setLearningMinConfidence(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="learning-pattern-ttl">Learning pattern expiry (days)</Label>
                <Input id="learning-pattern-ttl" type="number" min="7" max="730" value={learningPatternTtl} onChange={(e) => setLearningPatternTtl(e.target.value)} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">These thresholds affect future business-local learning patterns. Changing them recalculates existing eligible patterns; no cross-business sharing is enabled by these settings.</p>
          </section>

          <section hidden={activeSection !== "settings"} id="admin-service-switches" className="space-y-4 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Service switches</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                These switches and the central Meta connection are stored in Supabase Admin settings.
                Provider credentials remain server-side.
              </p>
            </div>
            <div className="max-w-2xl space-y-2">
              <Label htmlFor="superclerk-meta-connection">Central Superclerk Meta Ads connection</Label>
              <select
                id="superclerk-meta-connection"
                value={selectedMetaConnectionId}
                onChange={(event) => setSelectedMetaConnectionId(event.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                disabled={metaConnections.isLoading || metaConnections.isError}
              >
                <option value="">Automatic (only when exactly one connection is ready)</option>
                {(metaConnections.data ?? []).map((connection) => (
                  <option
                    key={connection.id}
                    value={connection.id}
                    disabled={connection.status !== "ready"}
                  >
                    {connection.label} · {connection.id} · {connection.status}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {metaConnections.isLoading
                  ? "Loading connections from Superclerk…"
                  : metaConnections.isError
                    ? "Superclerk connections could not be loaded. Check the API key and refresh Admin."
                    : "Choose the single central Kaliza connection. Disconnected connections cannot be selected. If left automatic, Kaliza proceeds only when one ready Meta connection exists."}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["agent", "Kaliza AI agent", agentEnabled, setAgentEnabled],
                ["payments", "Flutterwave payments", paymentsEnabled, setPaymentsEnabled],
                ["meta", "Meta campaign execution", metaEnabled, setMetaEnabled],
                ["intelligence", "Shared business intelligence", intelligenceEnabled, setIntelligenceEnabled],
                [
                  "notifications",
                  "Bird SMS notifications",
                  notificationsEnabled,
                  setNotificationsEnabled,
                ],
              ].map(([id, label, value, setter]) => (
                <label
                  key={String(id)}
                  className="flex items-center justify-between gap-4 rounded-xl border border-border/70 px-4 py-3 text-sm"
                >
                  <span className="font-medium">{String(label)}</span>
                  <input
                    aria-label={String(label)}
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                </label>
              ))}
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border/70 pt-6">
            <p className="text-xs text-muted-foreground">
              Current minimum deposit:{" "}
              {formatMoney(config.data.min_deposit_minor, config.data.currency)} · Active threshold:{" "}
              {formatMoney(config.data.min_active_balance_minor, config.data.currency)}
            </p>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}{" "}
              Save platform policy
            </Button>
          </div>
        </>
      )}
      <section hidden={activeSection !== "operations"} id="admin-provider-health" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Provider health</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Last recorded health from the scheduled maintenance worker and provider workflows.
          </p>
        </div>
        {operations.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading provider health…</p>
        ) : operations.isError ? (
          <p className="text-sm text-destructive">Provider health could not be loaded.</p>
        ) : (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.health ?? []).map((item) => (
              <div
                key={item.provider}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div>
                  <p className="font-medium capitalize">{item.provider}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.last_checked_at
                      ? "Checked " + new Date(item.last_checked_at).toLocaleString()
                      : "No check recorded"}
                    {item.last_error_code ? " · " + item.last_error_code : ""}
                    {item.metadata?.message ? " · " + item.metadata.message : ""}
                  </p>
                </div>
                <StatusBadge
                  status={
                    item.status === "healthy"
                      ? "active"
                      : item.status === "disabled" || item.status === "not_configured"
                        ? "pending"
                        : "failed"
                  }
                >
                  {item.status}
                </StatusBadge>
              </div>
            ))}
            {!(operations.data?.health ?? []).length && (
              <p className="py-4 text-sm text-muted-foreground">
                No provider health checks have been recorded yet.
              </p>
            )}
          </div>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-user-and-business-access" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">User and business access</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Only the two platform roles are available: user and admin. Role changes are recorded in
            the administrator audit log.
          </p>
        </div>
        {users.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading users…</p>
        ) : users.isError ? (
          <p className="text-sm text-destructive">User directory could not be loaded.</p>
        ) : (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(users.data ?? []).map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{item.email || item.id}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.businesses.length} businesses · Joined{" "}
                    {new Date(item.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={item.role === "admin" ? "active" : "pending"}>
                    {item.role}
                  </StatusBadge>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={changeRole.isPending}
                    onClick={() =>
                      changeRole.mutate({
                        targetUserId: item.id,
                        role: item.role === "admin" ? "user" : "admin",
                      })
                    }
                  >
                    {item.role === "admin" ? "Make user" : "Make admin"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-agent-task-monitoring" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Agent task monitoring</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Recent business-scoped agent tasks, tool execution outcomes and recorded provider costs.
          </p>
        </div>
        {(operations.data?.tasks ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.tasks ?? []).map((task) => (
              <div key={task.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-medium">
                    {task.businesses?.[0]?.name ?? "Business"} · {task.input_text.slice(0, 100)}
                  </p>
                  <StatusBadge
                    status={
                      task.status === "completed"
                        ? "active"
                        : task.status === "processing"
                          ? "pending"
                          : "failed"
                    }
                  >
                    {task.status}
                  </StatusBadge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {new Date(task.created_at).toLocaleString()} · {task.actual_credits} credits ·
                  Provider cost{" "}
                  {task.provider_cost_usd == null
                    ? "pending"
                    : "$" + Number(task.provider_cost_usd).toFixed(6)}
                </p>
                {getUsageComponents(task.provider_usage_details).length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {getUsageComponents(task.provider_usage_details)
                      .map(
                        (component) =>
                          `${component.component_type ?? "usage"}: ${component.provider_model ?? "model"} · ${Number(component.provider_cost_usd ?? 0).toFixed(6)}${component.cost_source === "estimated" ? " (estimated)" : ""}`,
                      )
                      .join("  |  ")}
                  </p>
                )}
                {task.error_code && <p className="text-xs text-destructive">{task.error_code}</p>}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No agent tasks have been recorded.</p>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-meta-campaign-reconciliation" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Meta campaign reconciliation</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Campaigns with uncertain provider state remain budget-reserved until Meta confirms they
            are paused.
          </p>
        </div>
        {(operations.data?.campaigns ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.campaigns ?? []).map((campaign) => (
              <div
                key={campaign.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {getRelatedBusinessName(campaign.businesses) ?? "Business"}{" "}
                    · {campaign.name}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {campaign.pause_reason ?? "pending reconciliation"} ·{" "}
                    {campaign.provider_campaign_id
                      ? "Meta ID " + campaign.provider_campaign_id
                      : "Meta campaign ID not yet recorded"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {new Date(campaign.created_at).toLocaleString()}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={campaignReconcile.isPending}
                  onClick={() => campaignReconcile.mutate(campaign.id)}
                >
                  {campaignReconcile.isPending ? "Reconciling…" : "Reconcile and pause"}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No Meta campaigns require reconciliation.</p>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-withdrawal-review" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Withdrawal review</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Reconcile paused campaigns and delayed advertising spend before approving a manual payout.
            Internal notes and payout references are visible only to administrators.
          </p>
        </div>
        {(operations.data?.withdrawals ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.withdrawals ?? []).map((withdrawal) => (
              <div key={withdrawal.id} className="space-y-3 py-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {getRelatedBusinessName(withdrawal.businesses) ?? "Business"} ·{" "}
                      {formatMoney(Number(withdrawal.requested_minor), withdrawal.currency)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {withdrawal.status} · {new Date(withdrawal.requested_at).toLocaleString()}
                    </p>
                  </div>
                  <StatusBadge status={withdrawal.status}>{withdrawal.status}</StatusBadge>
                </div>
                {withdrawal.admin_note && (
                  <p className="text-sm text-muted-foreground">{withdrawal.admin_note}</p>
                )}
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    value={withdrawalNotes[withdrawal.id] ?? ""}
                    onChange={(event) =>
                      setWithdrawalNotes((old) => ({
                        ...old,
                        [withdrawal.id]: event.target.value,
                      }))
                    }
                    placeholder="Internal reconciliation note"
                    aria-label="Internal reconciliation note"
                  />
                  <Input
                    value={payoutReferences[withdrawal.id] ?? ""}
                    onChange={(event) =>
                      setPayoutReferences((old) => ({
                        ...old,
                        [withdrawal.id]: event.target.value,
                      }))
                    }
                    placeholder="External payout reference (required when paid)"
                    aria-label="External payout reference"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {withdrawal.status === "reconciling" && (
                    <Button
                      size="sm"
                      disabled={
                        withdrawalAction.isPending || !withdrawalNotes[withdrawal.id]?.trim()
                      }
                      onClick={() => withdrawalAction.mutate({ id: withdrawal.id, action: "resolve" })}
                    >
                      Resolve reconciliation
                    </Button>
                  )}
                  {["requested", "approved", "reconciling"].includes(withdrawal.status) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={withdrawalAction.isPending}
                      onClick={() => withdrawalAction.mutate({ id: withdrawal.id, action: "reject" })}
                    >
                      Reject
                    </Button>
                  )}
                  {withdrawal.status === "requested" && (
                    <Button
                      size="sm"
                      disabled={withdrawalAction.isPending}
                      onClick={() => withdrawalAction.mutate({ id: withdrawal.id, action: "approve" })}
                    >
                      Approve
                    </Button>
                  )}
                  {withdrawal.status === "approved" && (
                    <Button
                      size="sm"
                      disabled={withdrawalAction.isPending}
                      onClick={() => withdrawalAction.mutate({ id: withdrawal.id, action: "processing" })}
                    >
                      Mark processing
                    </Button>
                  )}
                  {["approved", "processing"].includes(withdrawal.status) && (
                    <Button
                      size="sm"
                      disabled={
                        withdrawalAction.isPending || !payoutReferences[withdrawal.id]?.trim()
                      }
                      onClick={() => withdrawalAction.mutate({ id: withdrawal.id, action: "paid" })}
                    >
                      Confirm payout paid
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No withdrawals require administrator review.</p>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-payment-reconciliation" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Payment reconciliation</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Pending checkouts and provider outcomes that need verification before funds or credits
            are allocated.
          </p>
        </div>
        {(operations.data?.payments ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.payments ?? []).map((payment) => (
              <div
                key={payment.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {getRelatedBusinessName(payment.businesses) ?? payment.purpose.replaceAll("_", " ")}{" "}
                    · {formatMoney(Number(payment.amount_minor), payment.currency)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {payment.reference} · {payment.provider_version} · {payment.status}
                    {payment.provider_status === "outcome_unknown"
                      ? " · provider outcome unknown"
                      : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {new Date(payment.created_at).toLocaleString()}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={paymentReconcile.isPending}
                  onClick={() => paymentReconcile.mutate(payment.id)}
                >
                  {paymentReconcile.isPending ? "Verifying…" : "Verify provider"}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No pending payment checkouts.</p>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-business-document-processing" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Business document processing</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Extraction, indexing, provider cost and any reconciliation required for uploaded
            business knowledge.
          </p>
        </div>
        {(operations.data?.artifacts ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.artifacts ?? []).map((artifact) => (
              <div key={artifact.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {artifact.businesses?.[0]?.name ?? "Business"} · {artifact.file_name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {new Date(artifact.created_at).toLocaleString()} ·{" "}
                      {artifact.credits_charged ?? 0} credits · Provider cost{" "}
                      {artifact.provider_cost_usd == null
                        ? "pending"
                        : "$" + Number(artifact.provider_cost_usd).toFixed(6)}
                    </p>
                  </div>
                  <StatusBadge
                    status={
                      artifact.processing_status === "ready"
                        ? "active"
                        : artifact.processing_status === "processing" ||
                            artifact.processing_status === "pending"
                          ? "pending"
                          : "failed"
                    }
                  >
                    {artifact.processing_status}
                  </StatusBadge>
                </div>
                {getUsageComponents(artifact.provider_usage_details).length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {getUsageComponents(artifact.provider_usage_details)
                      .map(
                        (component) =>
                          (component.component_type ?? "usage") +
                          ": " +
                          (component.provider_model ?? "model") +
                          " · $" +
                          Number(component.provider_cost_usd ?? 0).toFixed(6) +
                          (component.cost_source === "estimated" ? " (estimated)" : ""),
                      )
                      .join("  |  ")}
                  </p>
                )}
                {artifact.last_error && (
                  <p className="text-xs text-destructive">{artifact.last_error}</p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No business documents have been processed.
          </p>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-recent-ai-usage" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Recent AI usage</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Actual provider cost, retail value and customer credits are stored separately.
          </p>
        </div>
        {(operations.data?.usage ?? []).length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead>
                <tr className="border-b border-border/70 text-xs text-muted-foreground">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Task</th>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2 pr-3">Tokens</th>
                  <th className="py-2 pr-3">Provider cost</th>
                  <th className="py-2">Retail value</th>
                </tr>
              </thead>
              <tbody>
                {(operations.data?.usage ?? []).map((item) => (
                  <tr key={item.id} className="border-b border-border/50">
                    <td className="py-3 pr-3">{new Date(item.created_at).toLocaleDateString()}</td>
                    <td className="py-3 pr-3">
                      {item.task_type} · {item.credits_charged} credits
                    </td>
                    <td className="py-3 pr-3">
                      <span>{item.provider_model}</span>
                      {getUsageComponentsFromMetadata(item.metadata).length > 0 && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {getUsageComponentsFromMetadata(item.metadata)
                            .map(
                              (component) =>
                                `${component.provider_model ?? "model"} · ${Number(component.provider_cost_usd ?? 0).toFixed(6)}${component.cost_source === "estimated" ? " (estimated)" : ""}`,
                            )
                            .join(" + ")}
                        </p>
                      )}
                    </td>
                    <td className="num py-3 pr-3">
                      {Number(item.input_tokens) + Number(item.output_tokens)}
                    </td>
                    <td className="num py-3 pr-3">
                      {"$" + Number(item.provider_cost_usd).toFixed(6)}
                    </td>
                    <td className="num py-3">{"$" + Number(item.retail_value_usd).toFixed(6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No AI usage events have been recorded.</p>
        )}
      </section>

      <section hidden={activeSection !== "operations"} id="admin-administrator-audit-log" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Administrator audit log</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Recent role changes and operational actions.
          </p>
        </div>
        {(operations.data?.audit ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(operations.data?.audit ?? []).map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{item.action}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.entity_type} · {item.entity_id ?? "—"} · {item.actor_user_id}
                  </p>
                </div>
                <span className="text-xs text-muted-foreground">
                  {new Date(item.created_at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No administrator actions have been recorded.
          </p>
        )}
      </section>



      <section hidden={activeSection !== "operations"} id="admin-subscription-plan-intelligence-access" className="space-y-5 border-t border-border/70 pt-7">
        <div>
          <h2 className="text-xl font-semibold">Subscription plan intelligence access</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Every plan contributes eligible business data. This entitlement controls who can read premium shared intelligence. Access is checked against the active subscription on the server and in database row-level security.
          </p>
        </div>
        {billingItems.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading subscription plans…</p>
        ) : billingItems.isError ? (
          <p role="alert" className="text-sm text-destructive">Subscription plans could not be loaded.</p>
        ) : (billingItems.data?.plans ?? []).length ? (
          <div className="divide-y divide-border/70 border-y border-border/70">
            {(billingItems.data?.plans ?? []).map((plan) => (
              <label key={plan.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <span className="block font-medium">{plan.name} <span className="font-normal text-muted-foreground">({plan.code})</span></span>
                  <span className="text-xs text-muted-foreground">{plan.billing_period} · {plan.included_credits} credits</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Premium shared intelligence</span>
                  <input
                    type="checkbox"
                    checked={Number(plan.price_minor) > 0 && plan.entitlements?.shared_intelligence === true}
                    disabled={updatePlanIntelligence.isPending || Number(plan.price_minor) <= 0}
                    onChange={(event) => updatePlanIntelligence.mutate({ id: plan.id, enabled: event.target.checked })}
                    className="h-4 w-4 accent-primary"
                    aria-label={`Premium shared intelligence for ${plan.name}`}
                  />
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No subscription plans have been created yet.</p>
        )}
        <div className="grid gap-3 rounded-xl border border-border/70 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1"><Label htmlFor="plan-code">Plan code</Label><Input id="plan-code" value={planCode} onChange={(event) => setPlanCode(event.target.value)} placeholder="growth" /></div>
          <div className="space-y-1"><Label htmlFor="plan-name">Plan name</Label><Input id="plan-name" value={planName} onChange={(event) => setPlanName(event.target.value)} placeholder="Growth" /></div>
          <div className="space-y-1"><Label htmlFor="plan-price">Price ({config.data?.currency ?? "account currency"})</Label><Input id="plan-price" type="number" min="0.01" step="0.01" value={planPrice} onChange={(event) => setPlanPrice(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="plan-credits">Included AI credits</Label><Input id="plan-credits" type="number" min="0" step="1" value={planCredits} onChange={(event) => setPlanCredits(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="plan-period">Billing period</Label><select id="plan-period" value={planPeriod} onChange={(event) => setPlanPeriod(event.target.value as "monthly" | "yearly")} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></div>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={planSharedIntelligence} onChange={(event) => setPlanSharedIntelligence(event.target.checked)} className="h-4 w-4 accent-primary" /> Grant premium shared intelligence</label>
          <div className="flex items-end"><Button onClick={() => createPlan.mutate()} disabled={createPlan.isPending || !planCode.trim() || !planName.trim() || !planPrice.trim()}>{createPlan.isPending ? "Creating…" : "Create subscription plan"}</Button></div>
        </div>
      </section>


      {errorText && (
        <p role="alert" className="text-sm text-destructive">
          {errorText}
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-center gap-2 text-sm text-success">
          <Check className="h-4 w-4" />
          {notice}
        </p>
      )}
    </div>
  );
}

