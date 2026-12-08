import { describe, expect, it } from "vitest";
import { calculateDeposit, formatMoney, summariseLedger, toMinorUnits } from "./finance";

describe("calculateDeposit", () => {
  it("deducts the marketing fee from the gross deposit", () => {
    expect(calculateDeposit(10_000, 0.02)).toEqual({
      grossMinor: 10_000,
      feeRate: 0.02,
      feeMinor: 200,
      netMinor: 9_800,
    });
  });

  it("supports a zero fee and zero-value calculation", () => {
    expect(calculateDeposit(0, 0)).toEqual({
      grossMinor: 0,
      feeRate: 0,
      feeMinor: 0,
      netMinor: 0,
    });
  });

  it("rejects invalid minor-unit amounts and fee rates", () => {
    expect(() => calculateDeposit(-1, 0.02)).toThrow("Invalid deposit amount");
    expect(() => calculateDeposit(10.5, 0.02)).toThrow("Invalid deposit amount");
    expect(() => calculateDeposit(100, -0.01)).toThrow("Invalid fee rate");
    expect(() => calculateDeposit(100, 1)).toThrow("Invalid fee rate");
  });
});

describe("summariseLedger", () => {
  it("calculates available funds from net allocation, reservations, spend and holds", () => {
    const summary = summariseLedger([
      { entry_type: "deposit_gross", amount_minor: 10_000 },
      { entry_type: "marketing_fee", amount_minor: 200 },
      { entry_type: "net_allocation", amount_minor: 9_800 },
      { entry_type: "reservation", amount_minor: 2_000 },
      { entry_type: "reservation_release", amount_minor: 500 },
      { entry_type: "ad_spend", amount_minor: 1_000 },
      { entry_type: "withdrawal_freeze", amount_minor: 300 },
    ]);

    expect(summary).toEqual({
      grossMinor: 10_000,
      feesMinor: 200,
      netMinor: 9_800,
      reservedMinor: 1_500,
      spendMinor: 1_000,
      frozenMinor: 300,
      remainingMinor: 7_000,
    });
  });

  it("does not count Meta spend twice when reserved funds become actual spend", () => {
    const summary = summariseLedger([
      { entry_type: "net_allocation", amount_minor: 10_000 },
      { entry_type: "reservation", amount_minor: 10_000 },
      { entry_type: "reservation_release", amount_minor: 3_000 },
      { entry_type: "ad_spend", amount_minor: 3_000 },
    ]);
    expect(summary.remainingMinor).toBe(0);
    expect(summary.reservedMinor + summary.spendMinor).toBe(10_000);
  });

  it("counts a confirmed payout as spent after releasing its withdrawal hold", () => {
    const summary = summariseLedger([
      { entry_type: "net_allocation", amount_minor: 10_000 },
      { entry_type: "withdrawal_freeze", amount_minor: 1_000 },
      { entry_type: "withdrawal_freeze", amount_minor: -1_000 },
      { entry_type: "withdrawal_paid", amount_minor: 1_000 },
    ]);
    expect(summary.frozenMinor).toBe(1_000);
    expect(summary.remainingMinor).toBe(9_000);
  });
});

describe("formatMoney", () => {
  it("formats currency from minor units", () => {
    expect(formatMoney(12345, "USD")).toBe("$123.45");
  });
});

describe("toMinorUnits", () => {
  it("uses the configured currency precision instead of assuming two decimals", () => {
    expect(toMinorUnits(12.34, 2)).toBe(1234);
    expect(toMinorUnits(12.345, 3)).toBe(12345);
    expect(toMinorUnits(12, 0)).toBe(12);
  });

  it("rejects invalid or unsafe currency amounts", () => {
    expect(() => toMinorUnits(-1, 2)).toThrow("Invalid money amount");
    expect(() => toMinorUnits(1, -1)).toThrow("Invalid currency precision");
    expect(() => toMinorUnits(Number.MAX_SAFE_INTEGER, 2)).toThrow("Money amount is too large");
  });
});
