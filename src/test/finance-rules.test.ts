import { describe, it, expect } from "vitest";
import {
  balances,
  canAct,
  depositBreakdown,
  depositError,
  initialFinance,
  initialRules,
  withdrawalError,
} from "@/features/finance/model";
describe("Kaliza financial rules", () => {
  it("deducts 2% of a funded $10, leaving $9.80 allocation", () => {
    expect(depositBreakdown(10, initialRules)).toEqual({ deposit: 10, fee: 0.2, allocation: 9.8 });
  });
  it("charges the fee on funding rather than campaign expenditure", () => {
    const s = initialFinance();
    s.campaigns = s.campaigns.map((c) => ({ ...c, spent: 0 }));
    expect(balances(s).fees).toBe(333.47);
    expect(balances(s).allocation).toBe(16340);
  });
  it("separates subscription receipts from advertising customer funds", () => {
    expect(balances(initialFinance())).toMatchObject({
      funded: 16673.47,
      fees: 333.47,
      allocation: 16340,
      spend: 3840,
      balance: 12500,
      available: 8500,
      reserved: 4000,
    });
  });
  it("keeps failed deposits out of allocated funds", () => {
    const s = initialFinance();
    s.payments.push({
      id: "FAIL",
      date: "8 Dec",
      kind: "Advertising deposit",
      amount: 9000,
      fee: 180,
      status: "Failed",
      reference: "Decline",
    });
    expect(balances(s).funded).toBe(16673.47);
  });
  it("enforces the configurable US$10 minimum using the disclosed sample conversion", () => {
    expect(depositError(179.99, initialRules)).not.toBeNull();
    expect(depositError(180, initialRules)).toBeNull();
    expect(depositError(180, { ...initialRules, minimumUSD: 20 })).not.toBeNull();
  });
  it("blocks withdrawal while advertising is active or unsettled", () => {
    const s = initialFinance();
    expect(withdrawalError(s, 500)).not.toBeNull();
    s.campaigns = s.campaigns.map((c) => ({ ...c, status: "Paused" }));
    expect(withdrawalError(s, 500)).not.toBeNull();
    s.settled = true;
    expect(withdrawalError(s, 500)).toBeNull();
  });
  it("holds pending withdrawals separately without counting them as spent", () => {
    const s = initialFinance();
    s.settled = true;
    s.payments.push({
      id: "W",
      date: "8 Dec",
      kind: "Withdrawal",
      amount: 500,
      fee: 0,
      status: "Pending",
      reference: "Review",
    });
    expect(balances(s)).toMatchObject({
      balance: 12500,
      available: 12000,
      pending: 500,
      spend: 3840,
      returned: 0,
    });
  });
  it("settled refunds reduce customer balance without altering management revenue", () => {
    const s = initialFinance();
    s.settled = true;
    s.payments.push({
      id: "R",
      date: "8 Dec",
      kind: "Refund",
      amount: 500,
      fee: 0,
      status: "Settled",
      reference: "Review",
    });
    expect(balances(s)).toMatchObject({ balance: 12000, returned: 500, fees: 333.47 });
  });
  it("rejects withdrawals above available allocation", () => {
    const s = initialFinance();
    s.settled = true;
    s.campaigns = s.campaigns.map((c) => ({ ...c, status: "Paused" }));
    expect(withdrawalError(s, 12500.01)).not.toBeNull();
    expect(withdrawalError(s, 12500)).toBeNull();
    expect(withdrawalError(s, 0)).not.toBeNull();
  });
  it("requires financial authority for customer-fund actions", () => {
    expect(canAct("Observer", "funds")).toBe(false);
    expect(canAct("Finance", "funds")).toBe(true);
  });
  it("never reserves funds already held for withdrawal when advertising resumes", () => {
    const s = initialFinance();
    s.payments.push({
      id: "W-ALL",
      date: "8 Dec",
      kind: "Withdrawal",
      amount: 12500,
      fee: 0,
      status: "Pending",
      reference: "Review",
    });
    expect(balances(s)).toMatchObject({
      balance: 12500,
      pending: 12500,
      available: 0,
      reserved: 0,
    });
  });
  it("restricts access and platform-wide configuration to administrators", () => {
    expect(canAct("Finance", "access")).toBe(false);
    expect(canAct("Finance", "config")).toBe(false);
    expect(canAct("Administrator", "config")).toBe(true);
    expect(canAct("Administrator", "access")).toBe(true);
  });
});
