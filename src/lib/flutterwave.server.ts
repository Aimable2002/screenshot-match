import { providerJson, requiredEnv, requestId, ProviderRequestError } from "./provider-http.server";

type FlutterwaveEnvelope<T> = { status?: string; message?: string; data?: T };
type FlutterwaveOrder = {
  id?: string;
  reference?: string;
  status?: string;
  amount?: number;
  currency?: string;
  next_action?: {
    type?: string;
    redirect_url?: { url?: string };
    payment_instruction?: { note?: string };
  };
  redirect_url?: string;
  customer_id?: string;
  payment_method_details?: { id?: string; customer_id?: string; card?: { cof?: { enabled?: boolean; agreement_id?: string } } };
};

function baseUrl() {
  const configured = process.env["FLUTTERWAVE_BASE_URL"]?.trim();
  return (configured || "https://developersandbox-api.flutterwave.com").replace(/\/$/, "");
}

type FlutterwaveToken = { access_token?: string; expires_in?: number };
let cachedAccessToken: { value: string; expiresAt: number; clientId: string } | null = null;

async function getFlutterwaveAccessToken() {
  const clientId = requiredEnv("FLUTTERWAVE_CLIENT_ID");
  const clientSecret = requiredEnv("FLUTTERWAVE_CLIENT_SECRET");
  if (cachedAccessToken && cachedAccessToken.clientId === clientId && cachedAccessToken.expiresAt > Date.now() + 60_000)
    return cachedAccessToken.value;
  const response = await providerJson<FlutterwaveToken>(
    "https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "client_credentials",
      }).toString(),
    },
    { outcomeUnknownOnNetwork: false, outcomeUnknownOnHttpError: false },
  );
  if (!response.access_token) throw new Error("Flutterwave OAuth did not return an access token.");
  const expiresIn = Math.max(60, Number(response.expires_in ?? 600));
  cachedAccessToken = { value: response.access_token, expiresAt: Date.now() + expiresIn * 1000, clientId };
  return cachedAccessToken.value;
}

/** Read-only credential check: obtains an OAuth token without creating a payment. */
export async function checkFlutterwaveAuthentication() {
  try {
    await getFlutterwaveAccessToken();
    return { status: "healthy" as const, errorCode: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Flutterwave authentication failed.";
    return {
      status: "degraded" as const,
      errorCode: message.includes("Missing server environment variable") ? "credentials_missing" : "authentication_failed",
    };
  }
}

export async function flutterwaveRequest<T extends object>(
  path: string,
  options: { method?: "GET" | "POST"; body?: unknown; idempotencyKey?: string } = {},
): Promise<FlutterwaveEnvelope<T>> {
  const accessToken = await getFlutterwaveAccessToken();
  const trace = requestId();
  const method = options.method ?? "GET";
  return providerJson<FlutterwaveEnvelope<T>>(
    `${baseUrl()}${path}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Trace-Id": trace,
        ...(options.idempotencyKey ? { "X-Idempotency-Key": options.idempotencyKey } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    },
    { outcomeUnknownOnNetwork: method !== "GET", outcomeUnknownOnHttpError: method !== "GET" },
  );
}

export async function createFlutterwaveOrder(input: {
  amount: number;
  currency: string;
  reference: string;
  email: string;
  redirectUrl: string;
  paymentMethod: "card";
  customer: {
    fullName: string;
    phoneCountryCode: string;
    phoneNumber: string;
    city: string;
    country: string;
    line1: string;
    postalCode: string;
    state: string;
  };
}) {
  const [first = "Kaliza", ...rest] = input.customer.fullName.trim().split(/\s+/);
  const last = rest.join(" ") || first;
  const paymentMethod = { type: "card" };
  const result = await flutterwaveRequest<FlutterwaveOrder>("/orchestration/direct-orders", {
    method: "POST",
    idempotencyKey: input.reference.replace(/[^a-zA-Z0-9]/g, ""),
    body: {
      amount: input.amount,
      currency: input.currency,
      reference: input.reference,
      customer: {
        email: input.email,
        name: { first, last },
        phone: {
          country_code: input.customer.phoneCountryCode,
          number: input.customer.phoneNumber,
        },
        address: {
          city: input.customer.city,
          country: input.customer.country,
          line1: input.customer.line1,
          postal_code: input.customer.postalCode,
          state: input.customer.state,
        },
      },
      payment_method: paymentMethod,
      redirect_url: input.redirectUrl,
      meta: { kaliza_reference: input.reference, payment_method: input.paymentMethod },
    },
  });
  if (result.status === "failed" || result.status === "error") {
    console.error("[flutterwave-card-order-rejected]", {
      endpoint: "POST /orchestration/direct-orders",
      status: result.status,
      message: result.message?.slice(0, 500) ?? "No provider message",
    });
    throw new ProviderRequestError("We couldn’t complete that request right now. Please try again.", null, false);
  }
  const data = result.data;
  if (!data || typeof data.id !== "string" || !data.id)
    throw new ProviderRequestError(
      "Flutterwave accepted the order request but did not return an order ID.",
      201,
      true,
    );
  const orderId = data.id;
  const redirect = data.next_action?.redirect_url;
  const checkoutUrl =
    (typeof redirect === "string" ? redirect : redirect?.url) ?? data.redirect_url ?? null;
  if (!checkoutUrl)
    throw new ProviderRequestError(
      "Flutterwave created the order but did not return a checkout URL.",
      201,
      true,
    );
  return { orderId, checkoutUrl, status: data.status ?? "pending", raw: result };
}


export async function verifyFlutterwaveOrder(orderId: string) {
  const result = await flutterwaveRequest<FlutterwaveOrder>(
    `/orders/${encodeURIComponent(orderId)}`,
  );
  if (!result.data) throw new Error("Flutterwave order verification returned no order");
  return result.data;
}

export async function verifyFlutterwaveCharge(chargeId: string) {
  const result = await flutterwaveRequest<FlutterwaveOrder>(
    `/charges/${encodeURIComponent(chargeId)}`,
  );
  if (!result.data) throw new Error("Flutterwave charge verification returned no charge");
  return result.data;
}


export type FlutterwaveMobileNetwork = { id: string; network?: string; name?: string };

export async function getFlutterwaveMobileNetworks(countryCode: string) {
  const result = await flutterwaveRequest<FlutterwaveMobileNetwork[]>(
    `/mobile-networks?country=${encodeURIComponent(countryCode.toUpperCase())}`,
  );
  return (result.data ?? []).filter((item) => typeof item.id === "string" && item.id.length > 0);
}

type FlutterwaveCharge = FlutterwaveOrder & {
  customer_id?: string;
  payment_method_details?: {
    id?: string;
    type?: string;
    mobile_money?: { phone_number?: string; country_code?: string; network?: string };
  };
};

/**
 * Use Flutterwave's Orchestrator flow to create the customer, payment method
 * and charge together. This avoids separate /customers and /payment-methods
 * calls, which are independently permissioned and were failing in checkout.
 */
export async function createFlutterwaveMobileMoneyPayment(input: {
  amount: number;
  currency: string;
  reference: string;
  email: string;
  phoneCountryCode: string;
  network: string;
  phoneNumber: string;
  city: string;
  country: string;
  line1: string;
  postalCode: string;
  state: string;
  fullName?: string;
}) {
  const names = (input.fullName ?? "").trim().split(/\s+/).filter(Boolean);
  const first = names[0];
  const last = names.length > 1 ? names.slice(1).join(" ") : undefined;
  const chargeResult = await flutterwaveRequest<FlutterwaveCharge>("/orchestration/direct-charges", {
    method: "POST",
    idempotencyKey: input.reference.replace(/[^a-zA-Z0-9]/g, ""),
    body: {
      amount: input.amount,
      currency: input.currency,
      reference: input.reference,
      customer: {
        email: input.email,
        phone: { country_code: input.phoneCountryCode, number: input.phoneNumber },
        address: {
          city: input.city,
          country: input.country,
          line1: input.line1,
          postal_code: input.postalCode,
          state: input.state,
        },
        ...(first ? { name: { first, ...(last ? { last } : {}) } } : {}),
      },
      payment_method: {
        type: "mobile_money",
        mobile_money: {
          country_code: input.phoneCountryCode,
          network: input.network,
          phone_number: input.phoneNumber,
        },
      },
    },
  });
  if (chargeResult.status === "failed" || chargeResult.status === "error") {
    console.error("[flutterwave-mobile-money-rejected]", {
      endpoint: "POST /orchestration/direct-charges",
      status: chargeResult.status,
      message: chargeResult.message?.slice(0, 500) ?? "No provider message",
    });
    throw new ProviderRequestError("We couldn’t complete that request right now. Please try again.", null, false);
  }
  const charge = chargeResult.data;
  if (!charge?.id)
    throw new ProviderRequestError("Flutterwave may have accepted the mobile-money charge but did not return a charge ID.", 201, true);
  return {
    chargeId: charge.id,
    status: charge.status ?? "pending",
    paymentInstruction: charge.next_action?.payment_instruction?.note ?? "Approve the payment request on your phone.",
    raw: chargeResult,
  };
}) {
  const customerResult = await flutterwaveRequest<FlutterwaveCustomer>("/customers", {
    method: "POST",
    idempotencyKey: `${input.reference.replace(/[^a-zA-Z0-9]/g, "")}CUSTOMER`,
    body: { email: input.email },
  });
  if (customerResult.status === "failed" || customerResult.status === "error" || !customerResult.data?.id)
    throw new Error(customerResult.message || "Flutterwave could not register the payment customer.");

  const methodResult = await flutterwaveRequest<FlutterwavePaymentMethod>("/payment-methods", {
    method: "POST",
    idempotencyKey: `${input.reference.replace(/[^a-zA-Z0-9]/g, "")}METHOD`,
    body: {
      type: "mobile_money",
      customer_id: customerResult.data.id,
      mobile_money: {
        country_code: input.phoneCountryCode,
        network: input.network,
        phone_number: input.phoneNumber,
      },
    },
  });
  if (methodResult.status === "failed" || methodResult.status === "error" || !methodResult.data?.id)
    throw new Error(methodResult.message || "Flutterwave could not register this mobile-money account.");

  const chargeResult = await flutterwaveRequest<FlutterwaveCharge>("/charges", {
    method: "POST",
    idempotencyKey: input.reference.replace(/[^a-zA-Z0-9]/g, ""),
    body: {
      customer_id: customerResult.data.id,
      payment_method_id: methodResult.data.id,
      amount: input.amount,
      currency: input.currency,
      reference: input.reference,
    },
  });
  if (chargeResult.status === "failed" || chargeResult.status === "error")
    throw new Error(chargeResult.message || "Flutterwave rejected the mobile-money charge.");
  const charge = chargeResult.data;
  if (!charge?.id)
    throw new ProviderRequestError("Flutterwave may have accepted the mobile-money charge but did not return a charge ID.", 201, true);
  return {
    chargeId: charge.id,
    customerId: customerResult.data.id,
    paymentMethodId: methodResult.data.id,
    status: charge.status ?? "pending",
    paymentInstruction: charge.next_action?.payment_instruction?.note ?? "Approve the payment request on your phone.",
    raw: chargeResult,
  };
}

