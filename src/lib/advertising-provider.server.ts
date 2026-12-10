import { createSuperclerkAdvertisingProvider } from "./superclerk.server";
import {
  AdvertisingProviderError,
  type AdvertisingOperation,
  type AdvertisingProvider,
} from "./advertising-provider.contract";

export { AdvertisingProviderError } from "./advertising-provider.contract";
export type { AdvertisingOperation, AdvertisingProvider } from "./advertising-provider.contract";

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
