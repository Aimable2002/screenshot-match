import { createSuperclerkAdvertisingProvider } from "./superclerk.server";

export type AdvertisingOperation =
  | "account.get"
  | "campaign.create"
  | "campaign.get"
  | "campaigns.list"
  | "campaign.insights.get"
  | "campaign.status.set"
  | "adset.create"
  | "adset.status.set"
  | "creative.create"
  | "ad.create"
  | "ad.status.set";

export type AdvertisingProvider = {
  readonly id: string;
  execute(
    operation: AdvertisingOperation,
    input: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<Record<string, unknown>>;
  centralAccountReference(): string;
  centralPageReference(): string;
};

export class AdvertisingProviderError extends Error {
  constructor(readonly kind: string, message: string) {
    super(message);
    this.name = "AdvertisingProviderError";
  }
}

let providerCache: AdvertisingProvider | null = null;

export function getAdvertisingProvider(): AdvertisingProvider {
  if (providerCache) return providerCache;
  const providerId = (process.env["KALIZA_ADVERTISING_PROVIDER"] ?? "superclerk").trim().toLowerCase();
  if (providerId !== "superclerk") {
    throw new Error(
      `Advertising provider "${providerId}" is not configured. Configure an installed adapter before switching providers.`,
    );
  }
  providerCache = createSuperclerkAdvertisingProvider();
  return providerCache;
}

export function runAdvertisingOperation(
  operation: AdvertisingOperation,
  input: Record<string, unknown>,
  idempotencyKey?: string,
) {
  return getAdvertisingProvider().execute(operation, input, idempotencyKey);
}

export function centralAdvertisingAccountId() {
  return getAdvertisingProvider().centralAccountReference();
}

export function centralAdvertisingPageId() {
  return getAdvertisingProvider().centralPageReference();
}

export function isAdvertisingOutcomeUnknown(error: unknown) {
  return error instanceof AdvertisingProviderError && error.kind === "outcome_unknown";
}
