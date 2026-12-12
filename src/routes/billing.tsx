import { userFacingErrorMessage } from "@/lib/user-facing-errors";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ShellPage } from "@/components/app/app-shell";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { CreditCard, LoaderCircle, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState, PageHeader, StatusBadge } from "@/components/app/kit";
import { supabase } from "@/lib/supabase";
import { productionFeatures } from "@/lib/package-terms";
import { formatMoney } from "@/lib/finance";
import { getPublicSubscriptionPlans } from "@/lib/public-pricing.functions";
import {
  createPaymentIntent,
  getMobileMoneyNetworks,
  getMobileMoneyQuote,
  verifyMyPayment,
  cancelMySubscription,
} from "@/lib/payments.functions";

export const Route = createFileRoute("/billing")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
  },
  head: () => ({
    meta: [
      { title: "Billing and AI credits — Kaliza" },
      { property: "og:title", content: "Billing and AI credits — Kaliza" },
      { property: "og:description", content: "Manage Kaliza subscriptions, AI credits and usage." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "description", content: "Manage Kaliza subscriptions, AI credits and usage." },
    ],
  }),
  component: () => <ShellPage title="Plan & AI billing"><BillingPage /></ShellPage>,
});

function BillingPage() {
  const qc = useQueryClient();
  const [fullName, setFullName] = useState("");
  const [phoneCountryCode, setPhoneCountryCode] = useState("250");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [city, setCity] = useState("Kigali");
  const [country, setCountry] = useState("RW");
  const [countryDetected, setCountryDetected] = useState(false);
  const [line1, setLine1] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [state, setState] = useState("Kigali");
  const [paymentMethod, setPaymentMethod] = useState<"card" | "mobile_money" | null>(null);
  const [selectedPurchase, setSelectedPurchase] = useState<{ purpose: "subscription" | "ai_topup"; planId?: string; packageId?: string; name: string; price: string } | null>(null);
  const [mobileMoneyNetwork, setMobileMoneyNetwork] = useState("");
  const [pendingMobilePaymentId, setPendingMobilePaymentId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const checkoutRequestRef = useRef<{ key: string; id: string } | null>(null);
  const requestedPlanId = new URLSearchParams(window.location.search).get("plan");

  const billing = useQuery({
    queryKey: ["billing-catalogue"],
    queryFn: async () => {
      const [plans, packages, account, subscription, usage, config] = await Promise.all([
        supabase
          .from("subscription_plans")
          .select(
            "id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max",
          )
          .eq("active", true)
          .order("sort_order"),
        supabase
          .from("ai_credit_packages")
          .select("id,code,name,description,price_minor,currency,currency_precision,credits")
          .eq("active", true)
          .order("sort_order"),
        supabase
          .from("ai_credit_accounts")
          .select(
            "daily_credits_remaining,daily_reset_on,subscription_credits,purchased_credits,reserved_credits,debt_credits",
          )
          .maybeSingle(),
        supabase
          .from("subscriptions")
          .select(
            "id,plan_id,status,current_period_start,current_period_end,created_at,amount_minor,currency,currency_precision,plan_snapshot,subscription_plans(name,price_minor,currency,billing_period,included_credits,entitlements)",
          )
          .in("status", ["active", "past_due"])
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("ai_usage_events")
          .select(
            "id,task_type,provider_model,input_tokens,output_tokens,credits_charged,status,created_at",
          )
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("platform_config")
          .select("currency,currency_precision")
          .eq("id", true)
          .single(),
      ]);
      // The purchase catalogue is the critical path. Account history and usage are
      // supplementary: their RLS or schema failures must never hide purchasable plans.
      const planRows = plans.error ? await getPublicSubscriptionPlans() : (plans.data ?? []);
      return {
        plans: planRows,
        packages: packages.error ? [] : (packages.data ?? []),
        account: account.error ? null : account.data,
        subscription: subscription.error ? null : subscription.data,
        usage: usage.error ? [] : (usage.data ?? []),
        config: config.error ? null : config.data,
      };
    },
  });

  useEffect(() => {
    let cancelled = false;
    void supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      setFullName(String(data.user?.user_metadata?.["full_name"] ?? ""));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const mobileNetworks = useQuery({
    queryKey: ["flutterwave-mobile-networks", country],
    enabled: paymentMethod === "mobile_money" && /^[A-Z]{2}$/.test(country),
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return getMobileMoneyNetworks({ data: { accessToken: session.session.access_token, country: country.toUpperCase() } });
    },
  });
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/geo", { headers: { Accept: "application/json" } })
      .then(async (response) => { if (!response.ok) throw new Error("Country detection unavailable"); return await response.json() as { country?: string | null }; })
      .then((result) => {
        const supportedCountries = ["RW","KE","GH","UG","TZ","ZM","CM","CI","SN","CG","GA","TD","ET","MW","EG"];
        if (cancelled || !result.country || !supportedCountries.includes(result.country)) return;
        setCountry(result.country);
        const dialCodes: Record<string,string> = { RW:"250",KE:"254",GH:"233",UG:"256",TZ:"255",ZM:"260",CM:"237",CI:"225",SN:"221",CG:"242",GA:"241",TD:"235",ET:"251",MW:"265",EG:"20" };
        if (dialCodes[result.country]) setPhoneCountryCode(dialCodes[result.country]);
        setCountryDetected(true);
      }).catch(() => { if (!cancelled) setCountryDetected(false); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { setMobileMoneyNetwork(""); }, [country]);

  const mobileQuote = useQuery({
    queryKey: ["mobile-money-quote", selectedPurchase?.purpose, selectedPurchase?.planId, selectedPurchase?.packageId, country],
    enabled: Boolean(selectedPurchase && paymentMethod === "mobile_money" && /^[A-Z]{2}$/.test(country)),
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || !selectedPurchase) throw new Error("Sign in again.");
      return getMobileMoneyQuote({ data: { accessToken: session.session.access_token, country, ...(selectedPurchase.planId ? { planId: selectedPurchase.planId } : {}), ...(selectedPurchase.packageId ? { packageId: selectedPurchase.packageId } : {}) } });
    },
  });
  const verify = useMutation({
    mutationFn: async (input: { paymentId: string; transactionId?: string }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return verifyMyPayment({
        data: {
          accessToken: session.session.access_token,
          paymentIntentId: input.paymentId,
          ...(input.transactionId ? { transactionId: input.transactionId } : {}),
        },
      });
    },
    onSuccess: async (result) => {
      setErrorText(null);
      setNotice(
        result.ok && result.status === "succeeded"
          ? "Payment verified. Your plan or AI credits are now updated."
          : "Payment is still processing. Kaliza will allocate it only after Flutterwave confirms it.",
      );
      await qc.invalidateQueries({ queryKey: ["billing-catalogue"] });
    },
    onError: (error) =>
      setErrorText(userFacingErrorMessage(error, "Payment verification failed.")),
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentId = params.get("payment");
    if (!paymentId) return;
    const transactionId = params.get("transaction_id");
    void verify
      .mutateAsync({ paymentId, ...(transactionId ? { transactionId } : {}) })
      .then((result) => {
        if (result.ok && result.status === "succeeded") {
          const url = new URL(window.location.href);
          url.searchParams.delete("payment");
          url.searchParams.delete("transaction_id");
          url.searchParams.delete("status");
          window.history.replaceState({}, "", url.toString());
        }
      })
      .catch(() => undefined);
  }, []);

  const checkout = useMutation({
    mutationFn: async (input: {
      purpose: "subscription" | "ai_topup";
      planId?: string;
      packageId?: string;
      paymentMethod: "card" | "mobile_money";
      mobileMoneyNetwork?: string;
    }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      const customer = input.paymentMethod === "mobile_money"
        ? { fullName, phoneCountryCode, phoneNumber, city, country: country.toUpperCase(), line1, postalCode, state }
        : { fullName, phoneCountryCode, phoneNumber, city, country: country.toUpperCase(), line1, postalCode, state };
      const requestKey = JSON.stringify({
        purpose: input.purpose,
        planId: input.planId ?? null,
        packageId: input.packageId ?? null,
        paymentMethod: input.paymentMethod,
        mobileMoneyNetwork: input.mobileMoneyNetwork ?? null,
        customer,
      });
      if (!checkoutRequestRef.current || checkoutRequestRef.current.key !== requestKey)
        checkoutRequestRef.current = { key: requestKey, id: crypto.randomUUID() };
      const requestId = checkoutRequestRef.current.id;
      const result = await createPaymentIntent({
        data: {
          accessToken: session.session.access_token,
          requestId,
          purpose: input.purpose,
          paymentMethod: input.paymentMethod,
          ...(input.mobileMoneyNetwork ? { mobileMoneyNetwork: input.mobileMoneyNetwork } : {}),
          ...(input.planId ? { planId: input.planId } : {}),
          ...(input.packageId ? { packageId: input.packageId } : {}),
          customer,
        },
      });
      if (!result.ok) throw new Error(userFacingErrorMessage("message" in result ? result.message : null, "Payment could not start. Please try again."));
      return result;
    },
    onSuccess: (result, variables) => {
      checkoutRequestRef.current = null;
      if (variables.paymentMethod === "card" && result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        setPendingMobilePaymentId(result.paymentIntentId);
        const localAmount = "localAmountMinor" in result && "localCurrency" in result && typeof result.localAmountMinor === "number" && typeof result.localCurrency === "string"
          ? new Intl.NumberFormat(undefined, { style: "currency", currency: result.localCurrency }).format(result.localAmountMinor / Math.pow(10, "localPrecision" in result && typeof result.localPrecision === "number" ? result.localPrecision : 2))
          : null;
        const instruction = "paymentInstruction" in result ? result.paymentInstruction : null;
        setNotice([localAmount ? `Authorize ${localAmount} on your phone.` : null, instruction ?? "Approve the payment request on your mobile phone. Kaliza will allocate your purchase only after Flutterwave confirms it."].filter(Boolean).join(" "));
        setErrorText(null);
      }
    },
    onError: (error) => {
      const message = userFacingErrorMessage(error, "Checkout could not be started.");
      if (
        !/may have accepted|may have created|outcome.*unknown|reconciliation|same checkout request/i.test(
          message,
        )
      )
        checkoutRequestRef.current = null;
      setErrorText(message);
    },
  });

  const cancel = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return cancelMySubscription({ data: { accessToken: session.session.access_token } });
    },
    onSuccess: async () => {
      setNotice("Your recurring subscription has been cancelled.");
      setErrorText(null);
      await qc.invalidateQueries({ queryKey: ["billing-catalogue"] });
    },
    onError: (error) =>
      setErrorText(userFacingErrorMessage(error, "Subscription cancellation failed.")),
  });

  const cardCustomerReady =
    fullName.trim().length >= 2 && phoneCountryCode.length >= 1 &&
    phoneNumber.length >= 7 && city.trim().length >= 2 &&
    country.length === 2 && line1.trim().length >= 3 &&
    postalCode.trim().length >= 2 && state.trim().length >= 2;
  const mobileMoneyReady =
    /^[A-Z]{2}$/.test(country) && phoneCountryCode.length >= 1 &&
    phoneNumber.length >= 7 && city.trim().length >= 2 &&
    line1.trim().length >= 3 && postalCode.trim().length >= 2 &&
    state.trim().length >= 2 && Boolean(mobileMoneyNetwork) && Boolean(mobileQuote.data);
  const beginCheckout = (input: { purpose: "subscription" | "ai_topup"; planId?: string; packageId?: string }) => {
    setErrorText(null);
    if (!paymentMethod) {
      setNotice("Choose card or mobile money to continue.");
      document.getElementById("payment-method")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (paymentMethod === "mobile_money" && !mobileMoneyNetwork) {
      setNotice("Choose your mobile-money network to continue.");
      document.getElementById("payment-method")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (paymentMethod === "card" && !cardCustomerReady) {
      setNotice("Complete the card billing details to continue securely.");
      document.getElementById("card-billing-details")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (paymentMethod === "mobile_money" && !mobileMoneyReady) {
      setNotice("Complete the mobile-money details and wait for the local currency quote.");
      document.getElementById("mobile-money-details")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setNotice(null);
    checkout.mutate({ ...input, paymentMethod, ...(paymentMethod === "mobile_money" ? { mobileMoneyNetwork } : {}) });
  };

  const account = billing.data?.account;
  const subscription = billing.data?.subscription;
  const activePlan = (subscription?.plan_snapshot ?? subscription?.subscription_plans) as {
    name?: string;
    price_minor?: number;
    currency?: string;
    currency_precision?: number;
    billing_period?: string;
    included_credits?: number;
    image_commitment_min?: number | null;
    image_commitment_max?: number | null;
    video_commitment_min?: number | null;
    video_commitment_max?: number | null;
    entitlements?: Record<string, unknown>;
  } | null;
  return (
    <div className="space-y-8 reference-workspace billing-page">
      <PageHeader
        title="Billing and AI credits"
        description="Your AI credits, outstanding usage balance and automatic repayment are tracked separately from advertising funds."
        actions={<div className="flex flex-wrap gap-2"><Button variant="outline" asChild><Link to="/pricing">Compare plans</Link></Button><Button variant="outline" asChild><Link to="/wallet">Advertising funds</Link></Button><Button variant="ghost" asChild><Link to="/">Back to agent</Link></Button></div>}
      />
      {billing.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading billing information…</p>
      ) : billing.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Billing information could not be loaded. Refresh to try again.
        </p>
      ) : (
        <>
          <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            <div className="border-b border-border/70 pb-4 sm:border-b-0 sm:border-r sm:pr-5">
              <p className="text-xs text-muted-foreground">Daily free credits</p>
              <p className="num mt-2 text-3xl font-semibold">
                {account?.daily_credits_remaining ?? 0}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Reset date: {account?.daily_reset_on ?? "Next server reset"}
              </p>
            </div>
            <div className="border-b border-border/70 pb-4 sm:border-b-0 sm:border-r sm:px-5">
              <p className="text-xs text-muted-foreground">Subscription credits</p>
              <p className="num mt-2 text-3xl font-semibold">
                {account?.subscription_credits ?? 0}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Granted each successful billing cycle
              </p>
            </div>
            <div className="pb-4 sm:pl-5">
              <p className="text-xs text-muted-foreground">Purchased credits</p>
              <p className="num mt-2 text-3xl font-semibold">{account?.purchased_credits ?? 0}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Remain until consumed or adjusted
              </p>
            </div>
            <div className="border-t border-border/70 pt-4 sm:col-span-2 xl:border-l xl:border-t-0 xl:pl-5">
              <p className="text-xs text-muted-foreground">Outstanding AI usage balance</p>
              <p className={`num mt-2 text-3xl font-semibold ${Number(account?.debt_credits ?? 0) > 0 ? "text-destructive" : ""}`}>
                -{account?.debt_credits ?? 0}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {Number(account?.debt_credits ?? 0) > 0
                  ? "Automatically deducted from your next AI top-up or subscription credits."
                  : "No unpaid AI usage. Advertising funds are kept separate."}
              </p>
            </div>
          </section>

          <section className="space-y-4 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Your subscription</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose card or mobile money for each purchase. Subscription renewals are manual: complete a new payment before your current billing period ends.
              </p>
            </div>
            {subscription ? (
              <div className="flex flex-wrap items-center justify-between gap-4 border-y border-border/70 py-5">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">{activePlan?.name ?? "Kaliza plan"}</h3>
                    <StatusBadge status={subscription.status === "active" ? "active" : "pending"}>
                      {subscription.status}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {subscription.amount_minor != null
                      ? formatMoney(subscription.amount_minor, subscription.currency ?? activePlan?.currency ?? "USD", subscription.currency_precision ?? activePlan?.currency_precision ?? 2)
                      : activePlan?.price_minor != null
                        ? formatMoney(activePlan.price_minor, activePlan.currency ?? "USD", activePlan.currency_precision ?? 2)
                        : ""}{" "}
                    / {activePlan?.billing_period ?? "billing cycle"} ·{" "}
                    {activePlan?.included_credits ?? 0} credits per cycle
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {Number(activePlan?.price_minor ?? subscription.amount_minor ?? 0) > 0 && activePlan?.entitlements?.["shared_intelligence"] === true ? "Includes premium cross-business intelligence" : "Business-only intelligence access"}
                  </p>
                  {activePlan && <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{productionFeatures(activePlan).map(feature => <li key={feature}>{feature}</li>)}</ul>}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Current period ends{" "}
                    {subscription.current_period_end
                      ? new Date(subscription.current_period_end).toLocaleDateString()
                      : "when provider confirms"}
                  </p>
                </div>
                {["active", "past_due"].includes(subscription.status) && (
                  <Button
                    variant="outline"
                    disabled={cancel.isPending}
                    onClick={() => cancel.mutate()}
                  >
                    <XCircle className="mr-2 h-4 w-4" /> Cancel subscription
                  </Button>
                )}
              </div>
            ) : (
              <EmptyState
                icon={CreditCard}
                title="No active subscription"
                description="Choose a plan below to enable a recurring subscription allowance."
              />
            )}
          </section>

          {!selectedPurchase && (
          <section id="subscription-plans" className="space-y-4 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Subscription plans</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose a package to continue to secure checkout. Payment details are collected in the next step.
              </p>
            </div>
            {requestedPlanId && billing.data?.plans.some((plan) => plan.id === requestedPlanId) && (
              <p className="text-sm text-primary">
                Package selected from pricing: <strong>{billing.data.plans.find((plan) => plan.id === requestedPlanId)?.name}</strong>. Complete your payment details below, then continue with this package.
              </p>
            )}
            {billing.data?.plans.length ? (
              <div className="grid gap-4 md:grid-cols-2">
                {billing.data.plans.map((plan) => (
                  <article key={plan.id} className={requestedPlanId === plan.id ? "space-y-3 rounded-xl border border-primary bg-primary/5 p-4 pb-5 ring-1 ring-primary" : "space-y-3 border-b border-border/70 pb-5"}>
                    {requestedPlanId === plan.id && <p className="text-xs font-semibold text-primary">Your selected package</p>}
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold">{plan.name}</h3>
                        <p className="mt-1 text-xs text-muted-foreground">{plan.description}</p>
                      </div>
                      <p className="num text-lg font-semibold">
                        {formatMoney(plan.price_minor, plan.currency, plan.currency_precision)}
                      </p>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {plan.included_credits} AI credits · {plan.billing_period} recurring
                    </p>
                    <ul className="space-y-1 text-sm text-muted-foreground">{productionFeatures(plan).map(feature => <li key={feature}>{feature}</li>)}</ul>
                    <p className="text-xs text-muted-foreground">
                      {Number(plan.price_minor) > 0 && plan.entitlements?.shared_intelligence === true ? "Premium cross-business intelligence included" : "Business-only intelligence"}
                    </p>
                    {subscription?.status === "active" && Number(plan.price_minor) <= Number(activePlan?.price_minor ?? subscription.amount_minor ?? 0) ? (
                      <p className="text-sm text-muted-foreground">Current plan or lower tier</p>
                    ) : (
                      <Button onClick={() => { setSelectedPurchase({ purpose: "subscription", planId: plan.id, name: plan.name, price: formatMoney(plan.price_minor, plan.currency, plan.currency_precision) }); setPaymentMethod(null); setMobileMoneyNetwork(""); setNotice(null); setErrorText(null); }}>
                        Choose package
                      </Button>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No subscription plans are currently available.
              </p>
            )}
          </section>

          )}
          {!selectedPurchase && (
          <section id="ai-topups" className="space-y-4 border-t border-border/70 pt-7">
            <div>
              <h2 className="text-xl font-semibold">Buy more AI credits</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Purchased top-ups are separate from your subscription allowance.
              </p>
            </div>
            {billing.data?.packages.length ? (
              <div className="grid gap-4 md:grid-cols-2">
                {billing.data.packages.map((pack) => (
                  <article
                    key={pack.id}
                    className="flex items-center justify-between gap-4 border-b border-border/70 pb-4"
                  >
                    <div>
                      <h3 className="font-semibold">{pack.name}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {pack.credits} credits · {pack.description}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="num font-semibold">
                        {formatMoney(pack.price_minor, pack.currency)}
                      </p>
                      <Button
                        size="sm"
                        className="mt-2"
                        onClick={() => { setSelectedPurchase({ purpose: "ai_topup", packageId: pack.id, name: pack.name, price: formatMoney(pack.price_minor, pack.currency) }); setPaymentMethod(null); setMobileMoneyNetwork(""); setNotice(null); setErrorText(null); }}
                      >
                        Choose package
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No AI credit packages are currently available.
              </p>
            )}
          </section>

          )}
          {selectedPurchase && (
            <section className="space-y-6 border-t border-border/70 pt-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h2 className="text-xl font-semibold">Checkout</h2><p className="mt-1 text-sm text-muted-foreground">Package: <strong>{selectedPurchase.name}</strong> · {selectedPurchase.price}</p></div>
                <Button type="button" variant="outline" onClick={() => { setSelectedPurchase(null); setPaymentMethod(null); setMobileMoneyNetwork(""); setNotice(null); setErrorText(null); }}>Back to packages</Button>
              </div>
              <section id="payment-method" className="space-y-3">
                <h3 className="font-semibold">1. Choose how you want to pay</h3>
                <div className="flex flex-wrap gap-3">
                  <Button type="button" variant={paymentMethod === "card" ? "default" : "outline"} onClick={() => setPaymentMethod("card")}>Bank card</Button>
                  <Button type="button" variant={paymentMethod === "mobile_money" ? "default" : "outline"} onClick={() => setPaymentMethod("mobile_money")}>Mobile money</Button>
                </div>
              </section>
              {paymentMethod === "mobile_money" && (
                <section id="mobile-money-details" className="space-y-4 border-t border-border/70 pt-6">
                  <div><h3 className="font-semibold">2. Mobile-money details</h3><p className="mt-1 text-sm text-muted-foreground">Your country is detected automatically. We calculate the local payment amount from the package's USD price.</p></div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1"><Label htmlFor="mobile-country">Country</Label><select id="mobile-country" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={country} onChange={(e) => { const next=e.target.value; setCountry(next); const dialCodes: Record<string,string>={RW:"250",KE:"254",GH:"233",UG:"256",TZ:"255",ZM:"260",CM:"237",CI:"225",SN:"221",CG:"242",GA:"241",TD:"235",ET:"251",MW:"265",EG:"20"}; setPhoneCountryCode(dialCodes[next] ?? ""); }}>
                      <option value="RW">Rwanda</option><option value="KE">Kenya</option><option value="GH">Ghana</option><option value="UG">Uganda</option><option value="TZ">Tanzania</option><option value="ZM">Zambia</option><option value="CM">Cameroon</option><option value="CI">Côte d’Ivoire</option><option value="SN">Senegal</option><option value="CG">Republic of the Congo</option><option value="GA">Gabon</option><option value="TD">Chad</option><option value="ET">Ethiopia</option><option value="MW">Malawi</option><option value="EG">Egypt</option>
                    </select><p className="text-xs text-muted-foreground">{countryDetected ? "Detected automatically; change if needed." : "Select your country if automatic detection is unavailable."}</p></div>
                    <div className="space-y-1"><Label htmlFor="mobile-network">Mobile-money network</Label><select id="mobile-network" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={mobileMoneyNetwork} onChange={(e) => setMobileMoneyNetwork(e.target.value)} disabled={mobileNetworks.isLoading || mobileNetworks.isError}><option value="">{mobileNetworks.isLoading ? "Loading networks…" : "Choose network"}</option>{(mobileNetworks.data?.networks ?? []).map((network) => <option key={network.id} value={network.code}>{network.name}</option>)}</select>{mobileNetworks.isError && <p className="text-xs text-destructive">Networks are unavailable for this country.</p>}</div>
                    <div className="space-y-1"><Label htmlFor="mobile-dial-code">Phone country code</Label><Input id="mobile-dial-code" value={phoneCountryCode} onChange={(e) => setPhoneCountryCode(e.target.value.replace(/\D/g, ""))} /></div>
                    <div className="space-y-1"><Label htmlFor="mobile-phone">Mobile-money phone number</Label><Input id="mobile-phone" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, ""))} autoComplete="tel-national" /></div>
                    <div className="space-y-1"><Label htmlFor="mobile-city">City</Label><Input id="mobile-city" value={city} onChange={(e) => setCity(e.target.value)} /></div>
                    <div className="space-y-1"><Label htmlFor="mobile-state">State / Province</Label><Input id="mobile-state" value={state} onChange={(e) => setState(e.target.value)} /></div>
                    <div className="space-y-1 sm:col-span-2"><Label htmlFor="mobile-address">Billing address</Label><Input id="mobile-address" value={line1} onChange={(e) => setLine1(e.target.value)} autoComplete="street-address" /></div>
                    <div className="space-y-1"><Label htmlFor="mobile-postal">Postal code</Label><Input id="mobile-postal" value={postalCode} onChange={(e) => setPostalCode(e.target.value)} autoComplete="postal-code" /></div>
                  </div>
                  <div className="rounded-lg border border-border/70 p-4 space-y-2">
                    {mobileQuote.isLoading ? <p className="text-sm text-muted-foreground">Calculating local payment amount…</p> : mobileQuote.isError ? <p role="alert" className="text-sm text-destructive">{userFacingErrorMessage(mobileQuote.error, "Local currency quote unavailable. Please try again.")}</p> : mobileQuote.data ? <>
                      <div className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">Package price (USD)</span><strong>{new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(mobileQuote.data.usdAmount)}</strong></div>
                      <div className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">Amount to pay</span><strong className="text-xl">{new Intl.NumberFormat("en-US",{style:"currency",currency:mobileQuote.data.currency,maximumFractionDigits:mobileQuote.data.precision}).format(mobileQuote.data.localAmountMinor/Math.pow(10,mobileQuote.data.precision))}</strong></div>
                      <p className="text-xs text-muted-foreground">1 USD = {mobileQuote.data.rate} {mobileQuote.data.currency} · {mobileQuote.data.rateSource} · {mobileQuote.data.rateDate}</p>
                    </> : <p className="text-sm text-muted-foreground">Select a supported country to calculate your local amount.</p>}
                  </div>
                </section>
              )}
              {paymentMethod === "card" && (
                <section id="card-billing-details" className="space-y-4 border-t border-border/70 pt-6">
                  <div><h3 className="font-semibold">2. Card checkout details</h3><p className="mt-1 text-sm text-muted-foreground">Card details are entered securely on Flutterwave. These billing details initialize hosted card checkout.</p></div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1"><Label htmlFor="bill-name">Full name</Label><Input id="bill-name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" /></div>
                    <div className="grid grid-cols-[0.4fr_0.6fr] gap-3"><div className="space-y-1"><Label htmlFor="bill-code">Dial code</Label><Input id="bill-code" value={phoneCountryCode} onChange={(e) => setPhoneCountryCode(e.target.value.replace(/\D/g, ""))} /></div><div className="space-y-1"><Label htmlFor="bill-phone">Phone number</Label><Input id="bill-phone" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, ""))} /></div></div>
                    <div className="space-y-1"><Label htmlFor="bill-city">City</Label><Input id="bill-city" value={city} onChange={(e) => setCity(e.target.value)} /></div>
                    <div className="space-y-1"><Label htmlFor="bill-country">Country code</Label><Input id="bill-country" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} /></div>
                    <div className="space-y-1 md:col-span-2"><Label htmlFor="bill-address">Address</Label><Input id="bill-address" value={line1} onChange={(e) => setLine1(e.target.value)} /></div>
                    <div className="space-y-1"><Label htmlFor="bill-state">State / Province</Label><Input id="bill-state" value={state} onChange={(e) => setState(e.target.value)} /></div>
                    <div className="space-y-1"><Label htmlFor="bill-postal">Postal code</Label><Input id="bill-postal" value={postalCode} onChange={(e) => setPostalCode(e.target.value)} /></div>
                  </div>
                  {!cardCustomerReady && <p className="text-xs text-muted-foreground">Complete the card billing details before proceeding.</p>}
                </section>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4"><p className="text-sm text-muted-foreground">Your payment will be processed securely by Flutterwave.</p><Button onClick={() => beginCheckout({ purpose: selectedPurchase.purpose, ...(selectedPurchase.planId ? { planId: selectedPurchase.planId } : {}), ...(selectedPurchase.packageId ? { packageId: selectedPurchase.packageId } : {}) })} disabled={checkout.isPending || !paymentMethod || (paymentMethod === "mobile_money" ? !mobileMoneyReady : !cardCustomerReady)}>{checkout.isPending ? "Preparing payment…" : "Proceed"}</Button></div>
            </section>
          )}
          <section className="space-y-4 border-t border-border/70 pt-7">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">Recent AI usage</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Usage shows credits charged and the model selected by OpenRouter Auto Router.
                  Provider cost is not exposed.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => billing.refetch()}
                disabled={billing.isFetching}
              >
                <RefreshCw className="mr-2 h-4 w-4" /> Refresh
              </Button>
            </div>
            {billing.data?.usage.length ? (
              <div className="divide-y divide-border/70 border-y border-border/70">
                {billing.data.usage.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div>
                      <p className="font-medium">{item.task_type.replaceAll("_", " ")}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.provider_model ?? "OpenRouter Auto Router"} ·{" "}
                        {new Date(item.created_at).toLocaleString()}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="num font-semibold">{item.credits_charged} credits</p>
                      <p className="text-xs text-muted-foreground">
                        {item.input_tokens + item.output_tokens} tokens · {item.status}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No AI usage recorded yet.</p>
            )}
          </section>
        </>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      {errorText && (
        <p role="alert" className="text-sm text-destructive">
          {errorText}
        </p>
      )}
      {checkout.isPending && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Preparing secure checkout…
        </p>
      )}
    </div>
  );
}
