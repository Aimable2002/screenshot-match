import { createServerFn } from "@tanstack/react-start";
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requireAdmin } from "./admin.functions";
import {
  createFlutterwaveOrder,
  verifyFlutterwaveOrder,
  createFlutterwaveMobileMoneyPayment,
  getFlutterwaveMobileNetworks,
  verifyFlutterwaveCharge,
} from "./flutterwave.server";
import { constantTimeEqual, requiredEnv, ProviderRequestError } from "./provider-http.server";
import { notifyKalizaUser } from "./notifications.server";

const customerSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  phoneCountryCode: z.string().regex(/^\d{1,3}$/),
  phoneNumber: z.string().regex(/^\d{7,10}$/),
  city: z.string().trim().min(2).max(80).optional(),
  country: z.string().regex(/^[A-Z]{2}$/),
  line1: z.string().trim().min(3).max(120).optional(),
  postalCode: z.string().trim().min(2).max(20).optional(),
  state: z.string().trim().min(2).max(80).optional(),
});
const paymentSchema = z.object({
  accessToken: z.string().min(20),
  requestId: z.string().uuid(),
  businessId: z.string().uuid().optional(),
  purpose: z.enum(["ad_deposit", "ai_topup", "subscription"]),
  paymentMethod: z.enum(["card", "mobile_money"]),
  mobileMoneyNetwork: z.string().min(1).max(120).optional(),
  amountMinor: z.number().int().positive().optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  packageId: z.string().uuid().optional(),
  planId: z.string().uuid().optional(),
  customer: customerSchema,
});
const verifySchema = z.object({
  accessToken: z.string().min(20),
  paymentIntentId: z.string().uuid(),
  transactionId: z.string().optional(),
});
const cancelSchema = z.object({ accessToken: z.string().min(20) });

async function userFromToken(token: string) {
  const client = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired. Sign in again.");
  return data.user;
}
function amountDecimal(amountMinor: number, precision: number) {
  return amountMinor / Math.pow(10, precision);
}
function getValue(value: unknown, key: string) {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}


const mobileMoneyCurrencies: Record<string, { currency: string; precision: number }> = {
  RW: { currency: "RWF", precision: 0 }, KE: { currency: "KES", precision: 2 },
  GH: { currency: "GHS", precision: 2 }, UG: { currency: "UGX", precision: 0 },
  TZ: { currency: "TZS", precision: 2 }, ZM: { currency: "ZMW", precision: 2 },
  CM: { currency: "XAF", precision: 0 }, CI: { currency: "XOF", precision: 0 },
  SN: { currency: "XOF", precision: 0 }, CG: { currency: "XAF", precision: 0 },
  GA: { currency: "XAF", precision: 0 }, TD: { currency: "XAF", precision: 0 },
  ET: { currency: "ETB", precision: 2 }, MW: { currency: "MWK", precision: 2 }, EG: { currency: "EGP", precision: 2 },
};
const mobileMoneyDialCodes: Record<string, string> = { RW: "250", KE: "254", GH: "233", UG: "256", TZ: "255", ZM: "260", CM: "237", CI: "225", SN: "221", CG: "242", GA: "241", TD: "235", ET: "251", MW: "265", EG: "20" };
async function getUsdRate(currency: string) {
  if (currency === "USD") return { rate: 1, date: new Date().toISOString().slice(0, 10), source: "USD base" };
  const response = await fetch("https://open-rates.currencyfreaks.com/rates", {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Live exchange rates are temporarily unavailable. Please try again later.");
  const payload = await response.json() as { base?: string; date?: string; rates?: Record<string, string | number> };
  const rate = Number(payload.rates?.[currency]);
  if (payload.base !== "USD" || !Number.isFinite(rate) || rate <= 0 || !payload.date)
    throw new Error(`A verified USD exchange rate for ${currency} is unavailable.`);
  const age = Date.now() - new Date(payload.date).getTime();
  if (!Number.isFinite(age) || age > 48 * 60 * 60 * 1000)
    throw new Error("The exchange-rate provider returned an outdated quote. Please retry later.");
  return { rate, date: payload.date, source: "CurrencyFreaks Open Rates" };
}
export const getMobileMoneyQuote = createServerFn({ method: "GET" })
  .inputValidator((v) => z.object({
    accessToken: z.string().min(20),
    country: z.string().regex(/^[A-Z]{2}$/),
    planId: z.string().uuid().optional(),
    packageId: z.string().uuid().optional(),
  }).refine((v) => Boolean(v.planId) !== Boolean(v.packageId), "Choose exactly one package").parse(v))
  .handler(async ({ data }) => {
    await userFromToken(data.accessToken);
    const local = mobileMoneyCurrencies[data.country];
    if (!local) throw new Error("Flutterwave mobile money is not available in this country.");
    const admin = getAdminClient();
    const item = data.planId
      ? await admin.from("subscription_plans").select("id,name,price_minor,currency,currency_precision,active").eq("id", data.planId).eq("active", true).maybeSingle()
      : await admin.from("ai_credit_packages").select("id,name,price_minor,currency,currency_precision,active").eq("id", data.packageId!).eq("active", true).maybeSingle();
    if (item.error || !item.data) throw new Error("The selected package is no longer available.");
    const price = item.data;
    const quote = await getUsdRate(local.currency);
    const usdAmount = Number(price.price_minor) / Math.pow(10, Number(price.currency_precision ?? 2));
    const localAmountMinor = Math.round(usdAmount * quote.rate * Math.pow(10, local.precision));
    if (!Number.isSafeInteger(localAmountMinor) || localAmountMinor <= 0) throw new Error("The converted payment amount is invalid.");
    return {
      country: data.country, currency: local.currency, precision: local.precision,
      localAmountMinor, usdAmount, rate: quote.rate, rateDate: quote.date, rateSource: quote.source,
      packageName: price.name,
    };
  });

export const getMobileMoneyNetworks = createServerFn({ method: "GET" })
  .inputValidator((v) => z.object({ accessToken: z.string().min(20), country: z.string().regex(/^[A-Z]{2}$/) }).parse(v))
  .handler(async ({ data }) => {
    await userFromToken(data.accessToken);
    if (!mobileMoneyCurrencies[data.country]) throw new Error("Mobile money is not available for this country.");
    const networks = await getFlutterwaveMobileNetworks(data.country);
    return { networks: networks.map((item) => ({ id: item.id, code: item.network ?? item.name ?? item.id, name: item.name ?? item.network ?? item.id })) };
  });

async function notifyPayment(
  admin: ReturnType<typeof getAdminClient>,
  intent: Record<string, unknown>,
  subscriptionAutoRenewal = false,
  recoveredDebtCredits = 0,
) {
  const purpose = String(intent["purpose"]);
  const copy =
    purpose === "ad_deposit"
      ? {
          title: "Advertising funds added",
          body: "Flutterwave confirmed your payment. Your net advertising allocation is now available in the business wallet.",
        }
      : purpose === "ai_topup"
        ? {
            title: "AI credits added",
            body: recoveredDebtCredits > 0
              ? `Flutterwave confirmed your purchase. ${recoveredDebtCredits} credits were applied to your outstanding AI usage balance; any remaining credits are now available.`
              : "Flutterwave confirmed your purchase. Your AI credits are now available.",
          }
        : {
            title: "Subscription activated",
            body: recoveredDebtCredits > 0
              ? `Flutterwave confirmed your subscription payment. ${recoveredDebtCredits} included credits were applied to your outstanding AI usage balance; any remaining credits are now available.`
              : subscriptionAutoRenewal
                ? "Flutterwave confirmed your subscription payment and recurring card renewal is configured."
                : "Flutterwave confirmed your subscription payment. Your plan is active for the current billing period; automatic renewal is not configured, so renew before it ends.",
          };
  await notifyKalizaUser({
    admin,
    userId: String(intent["user_id"]),
    businessId: typeof intent["business_id"] === "string" ? String(intent["business_id"]) : null,
    category: "payment",
    title: copy.title,
    body: copy.body,
    idempotencyKey: `payment:${String(intent["id"])}:succeeded`,
  });
}

async function attachProviderSubscription(
  admin: ReturnType<typeof getAdminClient>,
  intent: Record<string, unknown>,
) {
  if (intent["purpose"] !== "subscription" || typeof intent["subscription_plan_id"] !== "string")
    return false;
  const { data: profile } = await admin.auth.admin.getUserById(String(intent["user_id"]));
  const { data: plan } = await admin
    .from("subscription_plans")
    .select("id,currency_precision")
    .eq("id", intent["subscription_plan_id"])
    .maybeSingle();
  if (!plan) return false;
  await admin
    .from("subscriptions")
    .update({
      customer_email: profile.user?.email ?? null,
      currency: String(intent["currency"]),
      amount_minor: Number(intent["amount_minor"]),
      currency_precision: Number(intent["currency_precision"] ?? plan.currency_precision ?? 2),
      cancel_at_period_end: true,
    })
    .eq("user_id", String(intent["user_id"]))
    .eq("plan_id", String(plan.id))
    .eq("status", "active");
  return false;
}

async function completeVerifiedIntent(
  admin: ReturnType<typeof getAdminClient>,
  intent: Record<string, unknown>,
  providerReference: string,
  payload: unknown,
) {
  const { data: completion, error } = await admin.rpc("kaliza_complete_payment", {
    p_payment_intent_id: String(intent["id"]),
    p_provider_reference: providerReference,
    p_provider_payload: payload,
  });
  if (error)
    throw new Error(
      "Payment was verified but account allocation needs reconciliation. Contact support.",
    );
  const recoveredDebtCredits = Number(
    completion && typeof completion === "object"
      ? (completion as Record<string, unknown>)["ai_debt_recovered"] ?? 0
      : 0,
  );
  const subscriptionAutoRenewal = await attachProviderSubscription(admin, intent);
  await notifyPayment(admin, intent, subscriptionAutoRenewal, recoveredDebtCredits);
  await recordFlutterwaveHealth(admin, "healthy");
}

async function recordFlutterwaveHealth(
  admin: ReturnType<typeof getAdminClient>,
  status: "healthy" | "degraded",
  error?: string,
) {
  try {
    await admin.from("integration_health").upsert({
      provider: "flutterwave",
      status,
      last_checked_at: new Date().toISOString(),
      ...(status === "healthy"
        ? { last_success_at: new Date().toISOString(), last_error_code: null, metadata: {} }
        : {
            last_error_code: "flutterwave_request_failed",
            metadata: { message: (error ?? "Flutterwave request failed").slice(0, 500) },
          }),
    });
  } catch (logError) {
    console.error("Flutterwave health logging failed", logError);
  }
}

export const createPaymentIntent = createServerFn({ method: "POST" })
  .inputValidator((v) => paymentSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await userFromToken(data.accessToken);
    const admin = getAdminClient();
    const { data: config, error: configError } = await admin
      .from("platform_config")
      .select("currency,currency_precision,min_deposit_minor,payments_enabled")
      .eq("id", true)
      .single();
    if (configError || !config) throw new Error("Payment configuration is unavailable.");
    if (!config.payments_enabled)
      throw new Error("Flutterwave payments are disabled by the administrator.");

    let amountMinor = 0,
      currency = "",
      currencyPrecision = 2,
      creditAmount: number | null = null;
    let packageId: string | null = null,
      planId: string | null = null,
      billingPeriodSnapshot: "monthly" | "yearly" | null = null,
      planSnapshot: Record<string, unknown> | null = null;
    const providerVersion = "v4" as const;
    if (data.purpose === "ad_deposit") {
      if (!data.businessId || !data.amountMinor)
        throw new Error("Select a business and enter a deposit amount.");
      const { data: business } = await admin
        .from("businesses")
        .select("id")
        .eq("id", data.businessId)
        .eq("owner_id", user.id)
        .maybeSingle();
      if (!business) throw new Error("This business is not available to your account.");
      if (data.currency && data.currency !== config.currency)
        throw new Error("Advertising deposits must use the platform settlement currency.");
      amountMinor = data.amountMinor;
      currency = config.currency;
      currencyPrecision = config.currency_precision;
      if (amountMinor < Number(config.min_deposit_minor))
        throw new Error("The deposit is below the configured minimum.");
    } else if (data.purpose === "ai_topup") {
      if (!data.packageId || data.businessId) throw new Error("Choose a valid AI credit package.");
      const { data: pack } = await admin
        .from("ai_credit_packages")
        .select("id,price_minor,currency,currency_precision,credits,active")
        .eq("id", data.packageId)
        .eq("active", true)
        .maybeSingle();
      if (!pack) throw new Error("This AI credit package is no longer available.");
      amountMinor = Number(pack.price_minor);
      currency = pack.currency;
      currencyPrecision = Number(pack.currency_precision);
      creditAmount = Number(pack.credits);
      packageId = pack.id;
    } else {
      if (!data.planId || data.businessId) throw new Error("Choose a valid subscription plan.");
      const { data: plan } = await admin
        .from("subscription_plans")
        .select("id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max,active")
        .eq("id", data.planId)
        .eq("active", true)
        .maybeSingle();
      if (!plan)
        throw new Error("This subscription plan is no longer available.");
      amountMinor = Number(plan.price_minor);
      currency = plan.currency;
      currencyPrecision = Number(plan.currency_precision);
      creditAmount = Number(plan.included_credits);
      billingPeriodSnapshot = plan.billing_period as "monthly" | "yearly";
      planSnapshot = {
        id: plan.id,
        code: plan.code,
        name: plan.name,
        description: plan.description,
        price_minor: Number(plan.price_minor),
        currency: plan.currency,
        currency_precision: Number(plan.currency_precision),
        billing_period: plan.billing_period,
        included_credits: Number(plan.included_credits),
        entitlements: plan.entitlements,
        image_commitment_min: plan.image_commitment_min,
        image_commitment_max: plan.image_commitment_max,
        video_commitment_min: plan.video_commitment_min,
        video_commitment_max: plan.video_commitment_max,
      };
      planId = plan.id;
    }

    let localAmountMinor: number | null = null;
    let localCurrency: string | null = null;
    let fxRate: number | null = null;
    let fxSource: string | null = null;
    let fxQuotedAt: string | null = null;
    if (data.paymentMethod === "mobile_money") {
      if (!data.mobileMoneyNetwork) throw new Error("Choose a mobile-money network.");
      const local = mobileMoneyCurrencies[data.customer.country];
      if (!local) throw new Error("Flutterwave mobile money is not supported for this country.");
      if (data.customer.phoneCountryCode !== mobileMoneyDialCodes[data.customer.country]) throw new Error("The phone dial code does not match the selected mobile-money country.");
      const quote = await getUsdRate(local.currency);
      localCurrency = local.currency; fxRate = quote.rate; fxSource = quote.source; fxQuotedAt = new Date().toISOString();
      localAmountMinor = Math.round(amountDecimal(amountMinor, currencyPrecision) * quote.rate * Math.pow(10, local.precision));
      if (localAmountMinor <= 0) throw new Error("The converted payment amount is invalid.");
    }
    if (data.paymentMethod === "card") {
      const customer = data.customer;
      if (!customer.fullName || !customer.city || !customer.line1 || !customer.postalCode || !customer.state)
        throw new Error("Complete the card billing details before continuing.");
    } else {
      if (!data.customer.phoneNumber || !data.customer.phoneCountryCode)
        throw new Error("Enter the mobile-money phone number and country code.");
      if (!data.customer.city || !data.customer.line1 || !data.customer.postalCode || !data.customer.state)
        throw new Error("Complete the billing address required to initiate a mobile-money payment.");
    }
    const reference = `KZ-${data.requestId.replace(/-/g, "")}`;
    const { data: existing } = await admin
      .from("payment_intents")
      .select(
        "id,status,checkout_url,provider_version,provider_status,purpose,amount_minor,currency,business_id,package_id,subscription_plan_id,reference,payment_method,provider_charge_id,payment_instruction,local_amount_minor,local_currency,fx_rate,fx_source,fx_quoted_at",
      )
      .eq("request_id", data.requestId)
      .eq("user_id", user.id)
      .maybeSingle();
    const retryV4Checkout = async (paymentIntentId: string, providerReference: string) => {
      const origin = process.env["KALIZA_APP_URL"] || "";
      if (!origin) throw new Error("KALIZA_APP_URL is required for payment redirects.");
      const redirectUrl = `${origin.replace(/\/$/, "")}/app/${data.purpose === "ad_deposit" ? "wallet" : "billing"}?payment=${paymentIntentId}`;
      const customer = { ...data.customer, email: user.email ?? "" };
      let order: { orderId: string; checkoutUrl: string; status: string; raw: unknown };
      try {
        order = await createFlutterwaveOrder({
          amount: amountDecimal(amountMinor, currencyPrecision),
          currency,
          reference: providerReference,
          email: customer.email,
          redirectUrl,
          paymentMethod: "card",
          customer: {
          fullName: data.customer.fullName!, phoneCountryCode: data.customer.phoneCountryCode,
          phoneNumber: data.customer.phoneNumber, city: data.customer.city!, country: data.customer.country,
          line1: data.customer.line1!, postalCode: data.customer.postalCode!, state: data.customer.state!,
        },
        });
      } catch (error) {
        const unknown = error instanceof ProviderRequestError && error.outcomeUnknown;
        if (!unknown)
          await admin
            .from("payment_intents")
            .update({ status: "failed", provider_status: "failed" })
            .eq("id", paymentIntentId);
        if (unknown)
          throw new Error(
            "Flutterwave may have accepted this payment request. Retry using the same checkout request; do not start a second payment.",
          );
        throw error;
      }
      const { error: updateError } = await admin
        .from("payment_intents")
        .update({
          provider_order_id: order.orderId,
          checkout_url: order.checkoutUrl,
          provider_status: order.status,
          status: "processing",
          provider_payload: order.raw,
        })
        .eq("id", paymentIntentId);
      if (updateError) {
        await admin
          .from("payment_intents")
          .update({
            status: "processing",
            provider_status: "outcome_unknown",
            provider_order_id: order.orderId,
            checkout_url: order.checkoutUrl,
            provider_payload: order.raw,
          })
          .eq("id", paymentIntentId);
        throw new Error(
          "Flutterwave may already have created this checkout. Kaliza could not finish recording it; keep this request ID and contact support if retrying does not recover it.",
        );
      }
      return {
        ok: true as const,
        paymentIntentId,
        checkoutUrl: order.checkoutUrl,
        providerVersion: "v4" as const,
      };
    };
    if (existing) {
      if (
        existing.purpose !== data.purpose ||
        Number(existing.amount_minor) !== amountMinor ||
        existing.currency !== currency ||
        existing.payment_method !== data.paymentMethod ||
        existing.business_id !== (data.businessId ?? null) ||
        existing.package_id !== (packageId ?? null) ||
        existing.subscription_plan_id !== (planId ?? null) ||
        existing.provider_version !== providerVersion
      )
        throw new Error("Payment request id was already used for a different purchase.");
      if (existing.status === "processing" && existing.payment_method === "mobile_money" && existing.provider_charge_id)
        return { ok: true as const, paymentIntentId: existing.id, checkoutUrl: existing.checkout_url, paymentInstruction: existing.payment_instruction, localAmountMinor: existing.local_amount_minor, localCurrency: existing.local_currency, localPrecision: mobileMoneyCurrencies[data.customer.country]?.precision ?? 2, fxRate: existing.fx_rate, fxSource: existing.fx_source, fxQuotedAt: existing.fx_quoted_at, providerVersion: existing.provider_version };
      if (existing.status === "processing" && existing.payment_method === "mobile_money")
        throw new Error("This mobile-money request is awaiting provider reconciliation. Do not create another payment until its status is confirmed.");
      if (existing.status === "processing" && existing.checkout_url)
        return {
          ok: true as const,
          paymentIntentId: existing.id,
          checkoutUrl: existing.checkout_url,
          providerVersion: existing.provider_version,
        };
      if (existing.status === "succeeded")
        throw new Error(
          "This payment has already been completed. Refresh your wallet or billing page.",
        );
      if (existing.provider_version === "v4" && ["pending", "processing"].includes(existing.status))
        return await retryV4Checkout(existing.id, existing.reference);
      throw new Error(
        "This payment request has already failed or requires reconciliation. Start a new checkout only after its provider status is confirmed.",
      );
    }
    if (!existing) {
      let unresolvedQuery = admin
        .from("payment_intents")
        .select(
          "id,request_id,reference,status,checkout_url,provider_version,provider_status,purpose,amount_minor,currency,business_id,package_id,subscription_plan_id,payment_method,provider_charge_id,payment_instruction,local_amount_minor,local_currency,fx_rate,fx_source,fx_quoted_at",
        )
        .eq("user_id", user.id)
        .eq("purpose", data.purpose)
        .in("status", ["pending", "processing"]);
      // Subscription and top-up catalogue prices can change while an earlier checkout is pending.
      // Find the prior intent by the item identity, then refuse a second checkout if its saved quote differs.
      if (data.purpose === "ad_deposit") {
        unresolvedQuery = unresolvedQuery.eq("amount_minor", amountMinor).eq("currency", currency);
      }
      unresolvedQuery = data.businessId
        ? unresolvedQuery.eq("business_id", data.businessId)
        : unresolvedQuery.is("business_id", null);
      unresolvedQuery = packageId
        ? unresolvedQuery.eq("package_id", packageId)
        : unresolvedQuery.is("package_id", null);
      unresolvedQuery = planId
        ? unresolvedQuery.eq("subscription_plan_id", planId)
        : unresolvedQuery.is("subscription_plan_id", null);
      const { data: unresolved, error: unresolvedError } = await unresolvedQuery
        .order("created_at", { ascending: false })
        .limit(2);
      if (unresolvedError) throw new Error("Existing payment status could not be checked.");
      if ((unresolved ?? []).length > 1)
        throw new Error(
          "More than one checkout is awaiting reconciliation. Contact support before starting another payment.",
        );
      const previous = unresolved?.[0];
      if (previous) {
        if (Number(previous.amount_minor) !== amountMinor || previous.currency !== currency) {
          throw new Error("A previous checkout for this item is still awaiting confirmation at its earlier price. Resolve or allow it to expire before starting a checkout at the updated price.");
        }
        if (previous.payment_method !== data.paymentMethod) throw new Error("A different payment method is already awaiting confirmation for this purchase.");
        if (previous.status === "processing" && previous.payment_method === "mobile_money" && previous.provider_charge_id)
          return { ok: true as const, paymentIntentId: previous.id, checkoutUrl: previous.checkout_url, paymentInstruction: previous.payment_instruction, localAmountMinor: previous.local_amount_minor, localCurrency: previous.local_currency, localPrecision: mobileMoneyCurrencies[data.customer.country]?.precision ?? 2, fxRate: previous.fx_rate, fxSource: previous.fx_source, fxQuotedAt: previous.fx_quoted_at, providerVersion: previous.provider_version };
        if (previous.status === "processing" && previous.payment_method === "mobile_money") throw new Error("This mobile-money request is awaiting reconciliation. Do not create another charge.");
        if (previous.status === "processing" && previous.checkout_url)
          return {
            ok: true as const,
            paymentIntentId: previous.id,
            checkoutUrl: previous.checkout_url,
            providerVersion: previous.provider_version,
          };
        if (previous.provider_version === "v4")
          return await retryV4Checkout(previous.id, previous.reference);
        throw new Error(
          "A previous subscription checkout may still be active. Contact support before starting another payment.",
        );
      }
    }
    const { data: intent, error: insertError } = await admin
      .from("payment_intents")
      .insert({
        business_id: data.businessId ?? null,
        user_id: user.id,
        request_id: data.requestId,
        purpose: data.purpose,
        payment_method: data.paymentMethod,
        amount_minor: amountMinor,
        currency_precision: currencyPrecision,
        currency,
        credit_amount: creditAmount,
        billing_period_snapshot: billingPeriodSnapshot,
        plan_snapshot: planSnapshot,
        package_id: packageId,
        subscription_plan_id: planId,
        provider_version: providerVersion,
        reference,
        local_amount_minor: localAmountMinor,
        local_currency: localCurrency,
        fx_rate: fxRate,
        fx_source: fxSource,
        fx_quoted_at: fxQuotedAt,
        status: "pending",
      })
      .select("id")
      .single();
    if (insertError || !intent) throw new Error("The payment could not be initialized.");
    let providerMayHaveCreated = false;
    let providerOrderId: string | null = null,
      providerCheckoutUrl: string | null = null,
      providerPayload: unknown = null;
    try {
      const customer = { ...data.customer, email: user.email ?? "" };
      if (data.paymentMethod === "mobile_money") {
        const local = mobileMoneyCurrencies[data.customer.country];
        if (!local || !data.mobileMoneyNetwork || localCurrency !== local.currency || localAmountMinor == null || fxRate == null || !fxSource || !fxQuotedAt)
          throw new Error("Mobile-money country, network or exchange quote is invalid.");
        const charge = await createFlutterwaveMobileMoneyPayment({
          amount: localAmountMinor / Math.pow(10, local.precision), currency: local.currency, reference,
          email: customer.email,
          phoneCountryCode: data.customer.phoneCountryCode,
          network: data.mobileMoneyNetwork,
          phoneNumber: data.customer.phoneNumber,
          city: data.customer.city!,
          country: data.customer.country,
          line1: data.customer.line1!,
          postalCode: data.customer.postalCode!,
          state: data.customer.state!,
          ...(data.customer.fullName ? { fullName: data.customer.fullName } : {}),
        });
        const instruction = charge.paymentInstruction ?? "Approve the payment request on your mobile phone and authorize it using your operator PIN prompt.";
        const { error: saveError } = await admin.from("payment_intents").update({
          provider_charge_id: charge.chargeId, checkout_url: charge.checkoutUrl, provider_status: charge.status,
          payment_instruction: instruction, status: "processing", provider_payload: charge.raw,
        }).eq("id", intent.id);
        if (saveError) throw new Error("Mobile-money charge started but could not be recorded. Contact support before retrying.");
        await recordFlutterwaveHealth(admin, "healthy");
        return { ok: true as const, paymentIntentId: intent.id, checkoutUrl: null, paymentInstruction: instruction,
          localAmountMinor, localCurrency: local.currency, localPrecision: local.precision, fxRate, fxSource, fxQuotedAt, providerVersion };
      }
      const origin = process.env["KALIZA_APP_URL"] || "";
      if (!origin) throw new Error("KALIZA_APP_URL is required for the v4 card order return flow.");
      const redirectUrl = `${origin.replace(/\/$/, "")}/app/${data.purpose === "ad_deposit" ? "wallet" : "billing"}?payment=${intent.id}`;
      const order = await createFlutterwaveOrder({
        amount: amountDecimal(amountMinor, currencyPrecision),
        currency,
        reference,
        email: customer.email,
        redirectUrl,
        paymentMethod: "card",
        customer: data.customer,
      });
      const checkoutUrl = order.checkoutUrl;
      if (!checkoutUrl) throw new Error("Flutterwave did not return a hosted checkout URL.");
      providerMayHaveCreated = true;
      providerOrderId = order.orderId;
      providerCheckoutUrl = checkoutUrl;
      providerPayload = order.raw;
      const { error: updateError } = await admin
        .from("payment_intents")
        .update({
          provider_order_id: order.orderId,
          checkout_url: checkoutUrl,
          provider_status: order.status,
          status: "processing",
          provider_payload: order.raw,
        })
        .eq("id", intent.id);
      if (updateError)
        throw new Error("The Flutterwave v4 order was created but could not be recorded. Contact support before retrying.");
      await recordFlutterwaveHealth(admin, "healthy");
      return { ok: true as const, paymentIntentId: intent.id, checkoutUrl, providerVersion };
    } catch (error) {
      await recordFlutterwaveHealth(
        admin,
        "degraded",
        error instanceof Error ? error.message : "Checkout failed",
      );
      const outcomeUnknown =
        providerMayHaveCreated || (error instanceof ProviderRequestError && error.outcomeUnknown);
      await admin
        .from("payment_intents")
        .update({
          status: outcomeUnknown ? "processing" : "failed",
          provider_status: outcomeUnknown ? "outcome_unknown" : "failed",
          ...(providerOrderId ? { provider_order_id: providerOrderId } : {}),
          ...(providerCheckoutUrl ? { checkout_url: providerCheckoutUrl } : {}),
          ...(providerPayload
            ? { provider_payload: providerPayload }
            : {
                provider_payload: {
                  error: error instanceof Error ? error.message : "Checkout failed",
                },
              }),
        })
        .eq("id", intent.id);
      if (outcomeUnknown)
        throw new Error(
          "Flutterwave may have accepted this payment request. Retry using the same checkout request; do not start a second payment.",
        );
      throw error;
    }
  });

export const verifyMyPayment = createServerFn({ method: "POST" })
  .inputValidator((v) => verifySchema.parse(v))
  .handler(async ({ data }) => {
    const user = await userFromToken(data.accessToken);
    const admin = getAdminClient();
    const { data: intent, error } = await admin
      .from("payment_intents")
      .select("*")
      .eq("id", data.paymentIntentId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error || !intent) throw new Error("Payment intent not found.");
    if (intent.status === "succeeded") return { ok: true as const, status: "succeeded" };
    if (intent.payment_method === "mobile_money") {
      if (!intent.provider_charge_id) return { ok: false as const, status: intent.status };
      const charge = await verifyFlutterwaveCharge(intent.provider_charge_id);
      const currencyCountry: Record<string, string> = { RWF: "RW", KES: "KE", GHS: "GH", UGX: "UG", TZS: "TZ", ZMW: "ZM", XAF: "CM", XOF: "CI", ETB: "ET", MWK: "MW", EGP: "EG" };
      const local = mobileMoneyCurrencies[currencyCountry[String(intent.local_currency)] ?? ""];
      const expected = Number(intent.local_amount_minor) / Math.pow(10, local?.precision ?? 2);
      if (charge.reference !== intent.reference || charge.currency !== intent.local_currency || Math.abs(Number(charge.amount) - expected) > 0.000001)
        throw new Error("Flutterwave mobile-money verification did not match the saved local amount, currency and reference.");
      if (!["completed", "succeeded"].includes(String(charge.status).toLowerCase())) return { ok: false as const, status: charge.status ?? "pending" };
      await completeVerifiedIntent(admin, intent as Record<string, unknown>, String(charge.id ?? intent.provider_charge_id), charge);
      return { ok: true as const, status: "succeeded" };
    }
    if (!intent.provider_order_id) return { ok: false as const, status: intent.status };
    const order = await verifyFlutterwaveOrder(intent.provider_order_id);
    const expected = amountDecimal(
      Number(intent.amount_minor),
      Number(intent.currency_precision ?? 2),
    );
    if (
      order.reference !== intent.reference ||
      order.currency !== intent.currency ||
      Math.abs(Number(order.amount) - expected) > 0.000001
    ) {
      throw new Error(
        "Flutterwave verification did not match the expected amount, currency and reference.",
      );
    }
    if (order.status !== "completed" && order.status !== "succeeded")
      return { ok: false as const, status: order.status ?? "pending" };
    await completeVerifiedIntent(
      admin,
      intent as Record<string, unknown>,
      String(order.id ?? intent.provider_order_id),
      order,
    );
    return { ok: true as const, status: "succeeded" };
  });

export const cancelMySubscription = createServerFn({ method: "POST" })
  .inputValidator((v) => cancelSchema.parse(v))
  .handler(async ({ data }) => {
    const user = await userFromToken(data.accessToken);
    const admin = getAdminClient();
    const { data: subscription, error } = await admin
      .from("subscriptions")
      .select("id,plan_id,provider_subscription_id,provider_plan_id,customer_email")
      .eq("user_id", user.id)
      .in("status", ["active", "past_due"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !subscription) throw new Error("No active subscription was found.");
    const { error: updateError } = await admin.rpc("kaliza_set_subscription_status", {
      p_subscription_id: subscription.id,
      p_status: "cancelled",
    });
    if (updateError)
      throw new Error("The subscription cancellation needs reconciliation before it can be confirmed.");
    await notifyKalizaUser({
      admin,
      userId: user.id,
      category: "subscription",
      title: "Subscription cancelled",
      body: "Your recurring subscription has been cancelled. Your subscription AI allowance has been stopped.",
      idempotencyKey: `subscription:${subscription.id}:cancelled`,
    });
    return { ok: true as const };
  });

export async function handleFlutterwaveWebhook(request: Request) {
  const secret = requiredEnv("FLUTTERWAVE_WEBHOOK_SECRET");
  const rawBody = await request.text();
  if (rawBody.length > 1_000_000)
    return new Response("Payload too large", { status: 413 });

  // Flutterwave v4 signs the exact raw request body with HMAC-SHA256 and base64-encodes the digest.
  const signature = request.headers.get("flutterwave-signature");
  const expectedSignature = createHmac("sha256", secret).update(rawBody).digest("base64");
  const validSignature = signature ? constantTimeEqual(signature, expectedSignature) : false;
  if (!validSignature)
    return new Response("Unauthorized", { status: 401 });

  let payload: { event?: string; type?: string; data?: Record<string, unknown> };
  try {
    payload = JSON.parse(rawBody) as typeof payload;
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  const event = String(payload.event ?? payload.type ?? "");
  const data = payload.data ?? {};
  const reference = String(data["reference"] ?? data["tx_ref"] ?? "");
  const transactionId = String(data["id"] ?? "");
  const admin = getAdminClient();

  const { data: intent } = reference
    ? await admin.from("payment_intents").select("*").eq("reference", reference).maybeSingle()
    : { data: null };
  if (intent?.payment_method === "mobile_money") {
    const chargeId = String(intent.provider_charge_id ?? "");
    if (!chargeId) return new Response("Mobile-money charge is still being recorded", { status: 503 });
    const charge = await verifyFlutterwaveCharge(chargeId);
    const currencyCountry: Record<string, string> = { RWF: "RW", KES: "KE", GHS: "GH", UGX: "UG", TZS: "TZ", ZMW: "ZM", XAF: "CM", XOF: "CI", ETB: "ET", MWK: "MW" };
    const local = mobileMoneyCurrencies[currencyCountry[String(intent.local_currency)] ?? ""];
    const expected = Number(intent.local_amount_minor) / Math.pow(10, local?.precision ?? 2);
    if (charge.reference !== intent.reference || charge.currency !== intent.local_currency || Math.abs(Number(charge.amount) - expected) > 0.000001)
      return new Response("Mobile-money payment mismatch", { status: 200 });
    if (["failed", "cancelled", "voided"].includes(String(charge.status).toLowerCase())) {
      await admin.from("payment_intents").update({ status: "failed", provider_status: String(charge.status), provider_payload: charge }).eq("id", intent.id);
      return new Response("OK", { status: 200 });
    }
    if (["completed", "succeeded"].includes(String(charge.status).toLowerCase())) {
      await completeVerifiedIntent(admin, intent as Record<string, unknown>, String(charge.id ?? chargeId), charge);
    }
    return new Response("OK", { status: 200 });
  }
  if (intent && (event === "charge.failed" || event === "order.failed")) {
    const orderId = String(intent.provider_order_id ?? "");
    if (orderId) {
      const order = await verifyFlutterwaveOrder(orderId);
      if (["failed", "voided"].includes(String(order.status))) {
        await admin
          .from("payment_intents")
          .update({
            status: "failed",
            provider_status: String(order.status),
            provider_payload: payload,
          })
          .eq("id", intent.id);
        await notifyKalizaUser({
          admin,
          userId: intent.user_id,
          businessId: intent.business_id,
          category: "payment",
          title: "Payment was not completed",
          body: "Flutterwave confirmed that this payment order failed. No advertising funds or AI credits were allocated.",
          idempotencyKey: `payment:${intent.id}:failed`,
        });
      }
    }
    return new Response("OK", { status: 200 });
  }
  if (intent) {
    const orderId = String(intent.provider_order_id ?? "");
    if (!orderId) return new Response("Payment order is still being recorded", { status: 503 });
    const order = await verifyFlutterwaveOrder(orderId);
    const expected = amountDecimal(
      Number(intent.amount_minor),
      Number(intent.currency_precision ?? 2),
    );
    if (
      order.reference !== intent.reference ||
      order.currency !== intent.currency ||
      Math.abs(Number(order.amount) - expected) > 0.000001 ||
      !["completed", "succeeded"].includes(String(order.status))
    )
      return new Response("Payment not verified", { status: 200 });
    await completeVerifiedIntent(
      admin,
      intent as Record<string, unknown>,
      String(order.id ?? orderId),
      order,
    );
    return new Response("OK", { status: 200 });
  }

    return new Response("OK", { status: 200 });
}

const adminPaymentReconcileSchema = z.object({
  accessToken: z.string().min(20),
  paymentIntentId: z.string().uuid(),
});
export const adminReconcilePaymentIntent = createServerFn({ method: "POST" })
  .inputValidator((v) => adminPaymentReconcileSchema.parse(v))
  .handler(async ({ data }) => {
    const { admin } = await requireAdmin(data.accessToken);
    const { data: intent, error } = await admin
      .from("payment_intents")
      .select("*")
      .eq("id", data.paymentIntentId)
      .maybeSingle();
    if (error || !intent) throw new Error("Payment intent not found.");
    if (intent.status === "succeeded") return { ok: true as const, status: "succeeded" };
    if (intent.payment_method === "mobile_money") {
      if (!intent.provider_charge_id) return { ok: false as const, status: intent.status, message: "No Flutterwave charge ID is recorded yet; retry only after provider status is checked." };
      const charge = await verifyFlutterwaveCharge(intent.provider_charge_id);
      const currencyCountry: Record<string, string> = { RWF: "RW", KES: "KE", GHS: "GH", UGX: "UG", TZS: "TZ", ZMW: "ZM", XAF: "CM", XOF: "CI", ETB: "ET", MWK: "MW", EGP: "EG" };
      const local = mobileMoneyCurrencies[currencyCountry[String(intent.local_currency)] ?? ""];
      const expected = Number(intent.local_amount_minor) / Math.pow(10, local?.precision ?? 2);
      if (charge.reference !== intent.reference || charge.currency !== intent.local_currency || Math.abs(Number(charge.amount) - expected) > 0.000001 || !["completed", "succeeded"].includes(String(charge.status).toLowerCase()))
        return { ok: false as const, status: intent.status, message: "Flutterwave has not confirmed a matching completed mobile-money charge." };
      await completeVerifiedIntent(admin, intent as Record<string, unknown>, String(charge.id ?? intent.provider_charge_id), charge);
      return { ok: true as const, status: "succeeded" };
    }
    if (intent.provider_version === "v4") {
      if (!intent.provider_order_id)
        return {
          ok: false as const,
          status: intent.status,
          message:
            "No Flutterwave order ID is recorded. Retry the original checkout with its existing request ID to recover the idempotent order.",
        };
      const order = await verifyFlutterwaveOrder(intent.provider_order_id);
      const expected = amountDecimal(
        Number(intent.amount_minor),
        Number(intent.currency_precision ?? 2),
      );
      if (
        order.reference !== intent.reference ||
        order.currency !== intent.currency ||
        Math.abs(Number(order.amount) - expected) > 0.000001 ||
        !["completed", "succeeded"].includes(String(order.status).toLowerCase())
      )
        return {
          ok: false as const,
          status: intent.status,
          message: "Flutterwave has not confirmed a matching completed order.",
        };
      await completeVerifiedIntent(
        admin,
        intent as Record<string, unknown>,
        String(order.id ?? intent.provider_order_id),
        order,
      );
      return { ok: true as const, status: "succeeded" };
    }
    return {
      ok: false as const,
      status: intent.status,
      message: "Unsupported payment provider version.",
    };
  });
