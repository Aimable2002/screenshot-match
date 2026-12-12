import { userFacingErrorMessage } from "@/lib/user-facing-errors";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ShellPage } from "@/components/app/app-shell";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  Receipt,
  Wallet as WalletIcon,
  CreditCard,
  LoaderCircle,
  ArrowDownToLine,
} from "lucide-react";
import { EmptyState, PageHeader, StatusBadge } from "@/components/app/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveBusiness, walletQuery } from "@/lib/business";
import { formatMoney, type WalletSummary } from "@/lib/finance";
import { supabase } from "@/lib/supabase";
import { createPaymentIntent, getMobileMoneyNetworks, verifyMyPayment } from "@/lib/payments.functions";
import { requestBusinessWithdrawal } from "@/lib/withdrawals.functions";

export const Route = createFileRoute("/wallet")({
  ssr: false,
  beforeLoad: async () => { const { data } = await supabase.auth.getSession(); if (!data.session) throw redirect({ to: "/login" }); },
  head: () => ({
    meta: [
      { title: "Wallet — Kaliza" },
      { property: "og:title", content: "Wallet — Kaliza" },
      { property: "og:description", content: "Advertising deposits, fees, campaign reservations and withdrawals." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "description",
        content: "Advertising deposits, fees, campaign reservations and withdrawals.",
      },
    ],
  }),
  component: () => <ShellPage title="Advertising funds"><WalletPage /></ShellPage>,
});

/** Gross deposits, Kaliza fee and net ad allocation remain separate. */
const steps = [
  {
    label: "Gross deposits",
    hint: "Total verified payments received",
    key: "grossMinor",
    tone: "muted",
  },
  {
    label: "Marketing fees",
    hint: "Deducted from each successful deposit",
    key: "feesMinor",
    tone: "minus",
  },
  {
    label: "Net advertising allocation",
    hint: "The amount available to fund campaigns",
    key: "netMinor",
    tone: "strong",
  },
  {
    label: "Reserved for campaigns",
    hint: "Committed campaign budgets",
    key: "reservedMinor",
    tone: "minus",
  },
  {
    label: "Actual Meta spend",
    hint: "Spend confirmed by the advertising provider",
    key: "spendMinor",
    tone: "minus",
  },
  {
    label: "Withdrawal holds and payouts",
    hint: "Funds frozen or already paid out",
    key: "frozenMinor",
    tone: "minus",
  },
] as const satisfies readonly {
  key: keyof WalletSummary;
  label: string;
  hint: string;
  tone: string;
}[];

function WalletPage() {
  const { active } = useActiveBusiness();
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [fullName, setFullName] = useState("");
  const [phoneCountryCode, setPhoneCountryCode] = useState("250");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [city, setCity] = useState("Kigali");
  const [country, setCountry] = useState("RW");
  const [line1, setLine1] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [state, setState] = useState("Kigali");
  const [paymentMethod, setPaymentMethod] = useState<"card" | "mobile_money" | null>(null);
  const [mobileMoneyNetwork, setMobileMoneyNetwork] = useState("");
  const [pendingMobilePaymentId, setPendingMobilePaymentId] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawNotice, setWithdrawNotice] = useState<string | null>(null);
  const fundRequestRef = useRef<{ key: string; id: string } | null>(null);
  const withdrawRequestRef = useRef<{ key: string; id: string } | null>(null);

  const wallet = useQuery({ ...walletQuery(active?.id ?? ""), enabled: !!active });
  const config = useQuery({
    queryKey: ["wallet-config"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("platform_config")
        .select(
          "currency,currency_precision,min_deposit_minor,min_active_balance_minor,payments_enabled",
        )
        .eq("id", true)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const mobileNetworks = useQuery({
    queryKey: ["flutterwave-mobile-networks", country],
    enabled: paymentMethod === "mobile_money" && /^[A-Z]{2}$/.test(country),
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return getMobileMoneyNetworks({ data: { accessToken: session.session.access_token, country: country.toUpperCase() } });
    },
  });
  useEffect(() => { setMobileMoneyNetwork(""); }, [country]);

  const activity = useQuery({
    queryKey: ["wallet-activity", active?.id],
    enabled: !!active,
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user || !active) throw new Error("Sign in and select a business.");
      const [payments, withdrawals] = await Promise.all([
        supabase
          .from("payment_intents")
          .select("id,purpose,status,amount_minor,currency,created_at,reference")
          .eq("business_id", active.id)
          .order("created_at", { ascending: false })
          .limit(20),
        supabase
          .from("withdrawal_requests")
          .select("id,requested_minor,currency,status,requested_at,customer_message")
          .eq("business_id", active.id)
          .order("requested_at", { ascending: false })
          .limit(20),
      ]);
      if (payments.error || withdrawals.error)
        throw new Error("Wallet activity could not be loaded.");
      return { payments: payments.data ?? [], withdrawals: withdrawals.data ?? [] };
    },
  });

  const verify = useMutation({
    mutationFn: async (paymentIntentId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return verifyMyPayment({
        data: { accessToken: session.session.access_token, paymentIntentId },
      });
    },
    onSuccess: async (result) => {
      if (result.ok && result.status === "succeeded") {
        setPaymentNotice("Payment verified and allocated to the advertising wallet.");
        setPaymentError(null);
      } else
        setPaymentNotice(
          "Payment is still processing. Kaliza has not added funds until Flutterwave confirms it.",
        );
      await qc.invalidateQueries({ queryKey: ["wallet", active?.id] });
      await qc.invalidateQueries({ queryKey: ["wallet-activity", active?.id] });
    },
    onError: (error) =>
      setPaymentError(userFacingErrorMessage(error, "Payment verification failed.")),
  });

  useEffect(() => {
    if (!active?.id) return;
    const paymentId = new URLSearchParams(window.location.search).get("payment");
    if (!paymentId) return;
    let cancelled = false;
    const check = async () => {
      try {
        const { data: session } = await supabase.auth.getSession();
        if (!session.session) return;
        const result = await verifyMyPayment({
          data: { accessToken: session.session.access_token, paymentIntentId: paymentId },
        });
        if (cancelled) return;
        if (result.ok && result.status === "succeeded") {
          setPaymentNotice("Payment verified and allocated to the advertising wallet.");
          await qc.invalidateQueries({ queryKey: ["wallet", active.id] });
          await qc.invalidateQueries({ queryKey: ["wallet-activity", active.id] });
          const url = new URL(window.location.href);
          url.searchParams.delete("payment");
          window.history.replaceState({}, "", url.toString());
        } else
          setPaymentNotice(
            "Flutterwave has not confirmed this payment yet. You can check its status again below.",
          );
      } catch (error) {
        if (!cancelled)
          setPaymentError(userFacingErrorMessage(error, "Payment verification failed."));
      }
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [active?.id, qc]);

  const fund = useMutation({
    mutationFn: async (method: "card" | "mobile_money") => {
      if (!active || !config.data)
        throw new Error("Select a business and wait for wallet settings to load.");
      const numeric = Number(amount);
      if (!Number.isFinite(numeric) || numeric <= 0)
        throw new Error("Enter a valid deposit amount.");
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      const requestKey = JSON.stringify({
        businessId: active.id,
        amount: numeric,
        currency: config.data.currency,
        paymentMethod: method,
        mobileMoneyNetwork: method === "mobile_money" ? mobileMoneyNetwork : null,
        customer: {
          fullName,
          phoneCountryCode,
          phoneNumber,
          city,
          country,
          line1,
          postalCode,
          state,
        },
      });
      if (!fundRequestRef.current || fundRequestRef.current.key !== requestKey)
        fundRequestRef.current = { key: requestKey, id: crypto.randomUUID() };
      const requestId = fundRequestRef.current.id;
      const result = await createPaymentIntent({
        data: {
          accessToken: session.session.access_token,
          requestId,
          businessId: active.id,
          purpose: "ad_deposit",
          paymentMethod: method,
          ...(method === "mobile_money" ? { mobileMoneyNetwork } : {}),
          amountMinor: Math.round(numeric * Math.pow(10, config.data.currency_precision)),
          currency: config.data.currency,
          customer: {
            fullName,
            phoneCountryCode,
            phoneNumber,
            city,
            country: country.toUpperCase(),
            line1,
            postalCode,
            state,
          },
        },
      });
      if (!result.ok) throw new Error(userFacingErrorMessage("message" in result ? result.message : null, "Payment could not start. Please try again."));
      if (method === "card" && !result.checkoutUrl) throw new Error("Flutterwave did not return a checkout link.");
      return result;
    },
    onSuccess: (result, method) => {
      fundRequestRef.current = null;
      setPaymentError(null);
      if (method === "card" && result.checkoutUrl) window.location.assign(result.checkoutUrl);
      else {
        setPendingMobilePaymentId(result.paymentIntentId);
        setPaymentNotice("Mobile-money payment request sent. Approve it on your phone, then check its status below.");
      }
    },
    onError: (error) => {
      const message = userFacingErrorMessage(error, "Could not start payment.");
      if (!/may have accepted|outcome.*unknown|reconciliation|same checkout request/i.test(message))
        fundRequestRef.current = null;
      setPaymentError(message);
    },
  });

  const withdraw = useMutation({
    mutationFn: async () => {
      if (!active || !config.data || !wallet.data)
        throw new Error("Wallet details are not loaded.");
      const numeric = Number(withdrawAmount);
      if (!Number.isFinite(numeric) || numeric <= 0)
        throw new Error("Enter a valid withdrawal amount.");
      const amountMinor = Math.round(numeric * Math.pow(10, config.data.currency_precision));
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      const requestKey = JSON.stringify({ businessId: active.id, amountMinor });
      if (!withdrawRequestRef.current || withdrawRequestRef.current.key !== requestKey)
        withdrawRequestRef.current = { key: requestKey, id: crypto.randomUUID() };
      const requestId = withdrawRequestRef.current.id;
      return requestBusinessWithdrawal({
        data: {
          accessToken: session.session.access_token,
          businessId: active.id,
          requestId,
          amountMinor,
        },
      });
    },
    onSuccess: async (result) => {
      withdrawRequestRef.current = null;
      setWithdrawError(null);
      setWithdrawAmount("");
      setWithdrawNotice(
        result.campaignsRequiringPause > 0
          ? "Request received. Marketing is frozen, but one or more Meta campaigns still need manual pause confirmation. An administrator must reconcile spend before payout."
          : "Request received. Marketing is frozen and campaigns have been asked to pause. An administrator must reconcile delayed Meta spend before payout.",
      );
      await qc.invalidateQueries({ queryKey: ["wallet", active?.id] });
      await qc.invalidateQueries({ queryKey: ["wallet-activity", active?.id] });
    },
    onError: (error) =>
      setWithdrawError(userFacingErrorMessage(error, "Withdrawal request failed.")),
  });

  const fmt = (key: keyof WalletSummary) =>
    wallet.data ? formatMoney(wallet.data.summary[key], config.data?.currency ?? "USD") : "—";
  const currency = config.data?.currency ?? "USD";
  const precision = config.data?.currency_precision ?? 2;
  return (
    <div className="space-y-5 reference-workspace wallet-page">
      <PageHeader
        icon={WalletIcon}
        tagline="Grow your business with Kaliza!"
        title="Advertising Wallet"
        description="Manage your advertising funds and track your payment activity."
        actions={<div className="flex flex-wrap gap-2"><Button variant="outline" asChild><Link to="/billing">Plan & AI billing</Link></Button><Button variant="ghost" asChild><Link to="/">Back to agent</Link></Button></div>}
      />
      {!active ? (
        <EmptyState
          icon={WalletIcon}
          title="Select a business"
          description="Choose a business before viewing its advertising funds."
        />
      ) : (
        <>
          <section className="grid items-center gap-5 rounded-2xl bg-[linear-gradient(110deg,var(--color-midnight),oklch(0.3_0.05_165))] px-6 py-6 text-cloud shadow-card sm:px-8 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,18rem)]">
            <span className="hidden h-16 w-16 place-items-center rounded-2xl bg-primary text-primary-foreground md:grid"><WalletIcon className="h-8 w-8" /></span>
            <div className="min-w-0">
            <p className="text-lg font-bold text-cloud">
              Available advertising allocation
            </p>
            <p className="num mt-3 font-display text-4xl font-semibold tracking-tight text-mint">
              {wallet.isLoading ? "…" : fmt("remainingMinor")}
            </p>
            <p className="mt-2 max-w-xl text-sm leading-6 text-cloud/60">
              Net allocation remaining after fees, campaign commitments, confirmed Meta spend and
              withdrawal holds.
            </p>
            </div>
            <p className="border-cloud/15 text-sm leading-6 text-cloud/75 md:border-l md:pl-6">
              The marketing fee is deducted from each payment and the remainder becomes your Meta
              advertising allocation.
            </p>
          </section>
          {(wallet.error || activity.error || config.error) && (
            <p role="alert" className="text-sm text-destructive">
              Wallet information could not be loaded. Refresh to try again.
            </p>
          )}

          <div className="grid gap-5 lg:grid-cols-[0.85fr_1.15fr]">
            <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <h2 className="mb-4 text-base font-bold tracking-tight">Where the funds stand</h2>
              <ol className="divide-y divide-border/70">
                {steps.map((step) => (
                  <li
                    key={step.key}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 py-4"
                  >
                    <div>
                      <p
                        className={step.tone === "strong" ? "font-semibold" : "text-sm font-medium"}
                      >
                        {step.label}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">{step.hint}</p>
                    </div>
                    <span
                      className={`num text-sm font-semibold ${step.tone === "strong" ? "text-accent-foreground" : "text-foreground"}`}
                    >
                      {wallet.isLoading ? "…" : fmt(step.key)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-card">
              <div>
                <h2 className="text-base font-bold tracking-tight">Add advertising funds</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Choose card or mobile money. The configured marketing fee is deducted from your gross
                  payment; the remainder becomes your Meta advertising allocation.
                </p>
              </div>
              {config.data?.payments_enabled ? (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPaymentError(null);
                    setPaymentNotice(null);
                    if (!paymentMethod) { setPaymentError("Choose card or mobile money before continuing."); return; }
                    if (paymentMethod === "mobile_money" && !mobileMoneyNetwork) { setPaymentError("Choose your mobile-money network."); return; }
                    fund.mutate(paymentMethod);
                  }}
                >
                  <div className="space-y-2">
                    <Label>How would you like to pay?</Label>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant={paymentMethod === "card" ? "default" : "outline"} onClick={() => setPaymentMethod("card")}>Pay by card</Button>
                      <Button type="button" variant={paymentMethod === "mobile_money" ? "default" : "outline"} onClick={() => setPaymentMethod("mobile_money")}>Mobile money</Button>
                    </div>
                    {paymentMethod === "mobile_money" && <div className="space-y-2">
                      <Label htmlFor="wallet-mobile-network">Mobile-money network</Label>
                      <select id="wallet-mobile-network" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={mobileMoneyNetwork} onChange={(e) => setMobileMoneyNetwork(e.target.value)} disabled={mobileNetworks.isLoading || mobileNetworks.isError}>
                        <option value="">{mobileNetworks.isLoading ? "Loading available networks…" : "Choose a network"}</option>
                        {(mobileNetworks.data?.networks ?? []).map((network) => <option key={network.id} value={network.code}>{network.name}</option>)}
                      </select>
                      {mobileNetworks.isError && <p className="text-xs text-destructive">Mobile-money networks could not be loaded for this country.</p>}
                      {!mobileNetworks.isLoading && !mobileNetworks.isError && mobileNetworks.data?.networks.length === 0 && <p className="text-xs text-muted-foreground">No mobile-money networks are available for this country.</p>}
                    </div>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="deposit-amount">Deposit amount ({currency})</Label>
                    <Input
                      id="deposit-amount"
                      type="number"
                      min={Number(config.data.min_deposit_minor) / Math.pow(10, precision)}
                      step={1 / Math.pow(10, precision)}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="payer-name">Payer full name</Label>
                    <Input
                      id="payer-name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      autoComplete="name"
                    />
                  </div>
                  <div className="grid grid-cols-[0.4fr_0.6fr] gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="phone-code">Phone code</Label>
                      <Input
                        id="phone-code"
                        value={phoneCountryCode}
                        onChange={(e) => setPhoneCountryCode(e.target.value.replace(/\D/g, ""))}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone-number">Phone number</Label>
                      <Input
                        id="phone-number"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, ""))}
                        required
                        autoComplete="tel-national"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="billing-city">City</Label>
                      <Input
                        id="billing-city"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="billing-country">Country code</Label>
                      <Input
                        id="billing-country"
                        value={country}
                        onChange={(e) => setCountry(e.target.value.toUpperCase())}
                        maxLength={2}
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="billing-address">Billing address</Label>
                    <Input
                      id="billing-address"
                      value={line1}
                      onChange={(e) => setLine1(e.target.value)}
                      required
                      autoComplete="street-address"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="billing-state">State / Province</Label>
                      <Input
                        id="billing-state"
                        value={state}
                        onChange={(e) => setState(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="billing-postal">Postal code</Label>
                      <Input
                        id="billing-postal"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.target.value)}
                        required
                        autoComplete="postal-code"
                      />
                    </div>
                  </div>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={fund.isPending || !config.data || !paymentMethod || (paymentMethod === "mobile_money" && (!mobileMoneyNetwork || mobileNetworks.isLoading || mobileNetworks.isError))}
                  >
                    <CreditCard className="mr-2 h-4 w-4" />
                    {fund.isPending
                      ? "Preparing secure checkout…"
                      : paymentMethod === "mobile_money" ? "Send mobile-money payment request" : paymentMethod === "card" ? "Continue to secure card checkout" : "Choose a payment method"}
                  </Button>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Card details are entered only on Flutterwave hosted checkout. Mobile-money requests are authorized on your phone. Funds are allocated only after server-side verification.
                  </p>
                </form>
              ) : (
                <p className="rounded-xl border border-border/70 px-4 py-3 text-sm text-muted-foreground">
                  Payments are not enabled yet. An administrator must configure Flutterwave and
                  verify the webhook before accepting deposits.
                </p>
              )}
              {pendingMobilePaymentId && <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm">Mobile-money request sent. Complete authorization on your phone.</p>
                <Button type="button" variant="outline" onClick={() => verify.mutate(pendingMobilePaymentId)} disabled={verify.isPending}>Check mobile-money payment</Button>
              </div>}
              {paymentError && (
                <p role="alert" className="text-sm text-destructive">
                  {paymentError}
                </p>
              )}
              {paymentNotice && (
                <p role="status" className="text-sm text-muted-foreground">
                  {paymentNotice}
                </p>
              )}
            </section>
          </div>

          <section className="grid gap-5 lg:grid-cols-2 [&>div]:rounded-2xl [&>div]:border [&>div]:border-border [&>div]:bg-card [&>div]:p-5 [&>div]:shadow-card">
            <div>
              <h2 className="mb-4 text-base font-bold tracking-tight">Payment activity</h2>
              {activity.data?.payments.length ? (
                <ul className="divide-y divide-border/70 border-y border-border/70">
                  {activity.data.payments.map((payment) => (
                    <li key={payment.id} className="space-y-2 py-4 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <span className="num font-semibold">
                          {formatMoney(payment.amount_minor, payment.currency)}
                        </span>
                        <StatusBadge
                          status={
                            payment.status === "succeeded"
                              ? "active"
                              : payment.status === "failed"
                                ? "failed"
                                : "pending"
                          }
                        >
                          {payment.status}
                        </StatusBadge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {payment.purpose.replaceAll("_", " ")} ·{" "}
                        {new Date(payment.created_at).toLocaleString()}
                      </p>
                      {["pending", "processing"].includes(payment.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => verify.mutate(payment.id)}
                          disabled={verify.isPending}
                        >
                          Check payment status
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={Receipt}
                  title="No payment activity"
                  description="Your verified and pending advertising deposits will appear here."
                />
              )}
            </div>
            <div>
              <h2 className="mb-4 text-base font-bold tracking-tight">Funding history</h2>
              {wallet.data?.deposits.length ? (
                <ul className="divide-y divide-border/70 border-y border-border/70">
                  {wallet.data.deposits.map((deposit) => (
                    <li key={deposit.id} className="space-y-2 py-4 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <span className="num font-semibold">
                          {formatMoney(deposit.gross_minor, deposit.currency)}
                        </span>
                        <StatusBadge
                          status={
                            deposit.status === "succeeded"
                              ? "active"
                              : deposit.status === "failed"
                                ? "failed"
                                : "pending"
                          }
                        >
                          {deposit.status}
                        </StatusBadge>
                      </div>
                      {deposit.status === "succeeded" &&
                        deposit.fee_minor != null &&
                        deposit.net_minor != null && (
                          <p className="num text-xs text-muted-foreground">
                            Fee {Number(deposit.fee_rate) * 100}% ·{" "}
                            {formatMoney(deposit.fee_minor, deposit.currency)} · Net allocation{" "}
                            {formatMoney(deposit.net_minor, deposit.currency)}
                          </p>
                        )}
                      <p className="text-xs text-muted-foreground">
                        {new Date(deposit.created_at).toLocaleString()}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={Receipt}
                  title="No verified deposits"
                  description="Deposits appear here only after Flutterwave confirms payment."
                />
              )}
            </div>
          </section>

          <section className="grid gap-5 lg:grid-cols-2 [&>div]:rounded-2xl [&>div]:border [&>div]:border-border [&>div]:bg-card [&>div]:p-5 [&>div]:shadow-card">
            <div className="space-y-3">
              <div>
                <h2 className="text-base font-bold tracking-tight">Request a withdrawal</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Request only funds you no longer need for marketing.
                </p>
              </div>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setWithdrawError(null);
                  setWithdrawNotice(null);
                  withdraw.mutate();
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="withdraw-amount">Amount ({currency})</Label>
                  <Input
                    id="withdraw-amount"
                    type="number"
                    min={1 / Math.pow(10, precision)}
                    step={1 / Math.pow(10, precision)}
                    max={
                      wallet.data
                        ? wallet.data.summary.remainingMinor / Math.pow(10, precision)
                        : undefined
                    }
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    required
                  />
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  className="w-full"
                  disabled={withdraw.isPending || !wallet.data?.summary.remainingMinor}
                >
                  <ArrowDownToLine className="mr-2 h-4 w-4" />
                  {withdraw.isPending ? "Freezing funds…" : "Request withdrawal"}
                </Button>
              </form>
              <p className="text-xs leading-5 text-muted-foreground">
                A request immediately freezes the requested amount, pauses marketing and asks Meta
                to pause active campaigns. Kaliza reconciles delayed Meta spend before an
                administrator manually processes the payout. Marketing will not restart
                automatically.
              </p>
              {withdrawError && (
                <p role="alert" className="text-sm text-destructive">
                  {withdrawError}
                </p>
              )}
              {withdrawNotice && (
                <p role="status" className="text-sm text-muted-foreground">
                  {withdrawNotice}
                </p>
              )}
            </div>
            <div>
              <h2 className="mb-4 text-base font-bold tracking-tight">Withdrawal requests</h2>
              {activity.data?.withdrawals.length ? (
                <ul className="divide-y divide-border/70 border-y border-border/70">
                  {activity.data.withdrawals.map((item) => (
                    <li key={item.id} className="space-y-2 py-4 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <span className="num font-semibold">
                          {formatMoney(item.requested_minor, item.currency)}
                        </span>
                        <StatusBadge
                          status={
                            item.status === "paid"
                              ? "active"
                              : item.status === "rejected" || item.status === "cancelled"
                                ? "failed"
                                : "pending"
                          }
                        >
                          {item.status}
                        </StatusBadge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {new Date(item.requested_at).toLocaleString()}
                      </p>
                      {item.customer_message && (
                        <p className="text-xs text-muted-foreground">{item.customer_message}</p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-y border-border/70 py-5 text-sm text-muted-foreground">
                  No withdrawal requests.
                </p>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
