/** Money is handled in minor units (cents) to avoid floating-point drift. */
export interface DepositBreakdown {
  grossMinor: number;
  feeRate: number;
  feeMinor: number;
  netMinor: number;
}

/** Marketing fee is deducted from the deposit: fee = gross × rate, net = gross − fee. */
export function calculateDeposit(grossMinor: number, feeRate: number): DepositBreakdown {
  if (!Number.isInteger(grossMinor) || grossMinor < 0) throw new Error("Invalid deposit amount");
  if (feeRate < 0 || feeRate >= 1) throw new Error("Invalid fee rate");
  const feeMinor = Math.round(grossMinor * feeRate);
  return { grossMinor, feeRate, feeMinor, netMinor: grossMinor - feeMinor };
}

/** Convert a major-unit amount using the configured ISO currency precision. */
export function toMinorUnits(amount: number, precision: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid money amount");
  if (!Number.isInteger(precision) || precision < 0 || precision > 4)
    throw new Error("Invalid currency precision");
  const minor = Math.round(amount * 10 ** precision);
  if (!Number.isSafeInteger(minor)) throw new Error("Money amount is too large");
  return minor;
}

export function formatMoney(minor: number, currency = "USD", precision?: number) {
  const digits =
    new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    minor / Math.pow(10, precision ?? digits),
  );
}

export type LedgerType =
  | "deposit_gross"
  | "marketing_fee"
  | "net_allocation"
  | "reservation"
  | "reservation_release"
  | "ad_spend"
  | "withdrawal_freeze"
  | "withdrawal_paid"
  | "adjustment";

export interface WalletSummary {
  grossMinor: number;
  feesMinor: number;
  netMinor: number;
  reservedMinor: number;
  spendMinor: number;
  frozenMinor: number;
  remainingMinor: number;
}

/** Remaining balance starts from the NET allocation, never the gross deposit. */
export function summariseLedger(
  entries: { entry_type: LedgerType; amount_minor: number }[],
): WalletSummary {
  const sum = (t: LedgerType) =>
    entries.filter((e) => e.entry_type === t).reduce((a, e) => a + Number(e.amount_minor), 0);
  const grossMinor = sum("deposit_gross");
  const feesMinor = sum("marketing_fee");
  const netMinor = sum("net_allocation") + sum("adjustment");
  const reservedMinor = sum("reservation") - sum("reservation_release");
  const spendMinor = sum("ad_spend");
  const frozenMinor = sum("withdrawal_freeze") + sum("withdrawal_paid");
  return {
    grossMinor,
    feesMinor,
    netMinor,
    reservedMinor,
    spendMinor,
    frozenMinor,
    remainingMinor: netMinor - reservedMinor - spendMinor - frozenMinor,
  };
}
