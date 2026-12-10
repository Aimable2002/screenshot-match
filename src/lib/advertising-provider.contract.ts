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
