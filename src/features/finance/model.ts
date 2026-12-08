import { campaigns, plans } from "@/features/agent/mock-data";
export const currency = (n: number) =>
  `R${n.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const initialRules = {
  feePercent: 2,
  minimumUSD: 10,
  sampleZARPerUSD: 18,
  aiTopupPrice: 99,
  aiTopupUnits: 100,
  allowances: { Starter: 100, Growth: 500, Scale: 1500 },
};
export type Rules = typeof initialRules;
export type Plan = keyof Rules["allowances"];
export type Role = "Observer" | "Finance" | "Administrator";
export type RecordKind =
  "Advertising deposit" | "Subscription" | "AI credits" | "Withdrawal" | "Refund";
export interface Payment {
  id: string;
  date: string;
  kind: RecordKind;
  amount: number;
  fee: number;
  status: "Settled" | "Pending" | "Failed" | "Rejected";
  reference: string;
}
export interface Audit {
  id: string;
  action: string;
  actor: string;
  reason: string;
  time: string;
}
export interface FinanceState {
  rules: Rules;
  payments: Payment[];
  campaigns: typeof campaigns;
  plan: Plan;
  cancelling: boolean;
  used: number;
  paidCredits: number;
  settled: boolean;
  email: string;
  company: string;
  taxId: string;
  paymentMethod: string;
  audit: Audit[];
}
export const initialFinance = (): FinanceState => ({
  rules: structuredClone(initialRules),
  payments: [
    {
      id: "DEP-1042",
      date: "4 Dec 2026",
      kind: "Advertising deposit",
      amount: 16673.47,
      fee: 333.47,
      status: "Settled",
      reference: "Bank transfer · verified",
    },
    {
      id: "INV-1201",
      date: "1 Dec 2026",
      kind: "Subscription",
      amount: 799,
      fee: 0,
      status: "Settled",
      reference: "Growth · 1–31 Dec 2026",
    },
    {
      id: "PAY-1038",
      date: "30 Nov 2026",
      kind: "Advertising deposit",
      amount: 1000,
      fee: 20,
      status: "Failed",
      reference: "Payment declined · no funds allocated",
    },
  ],
  campaigns: campaigns.map((c) => ({ ...c })),
  plan: "Growth",
  cancelling: false,
  used: 342,
  paidCredits: 0,
  settled: false,
  email: "hello@bloomandbrew.example",
  company: "Bloom & Brew",
  taxId: "",
  paymentMethod: "Visa ending 4242",
  audit: [
    {
      id: "AUD-1001",
      action: "Deposit verified · DEP-1042",
      actor: "Finance · Priya",
      reason: "Bank reference matched; allocation R16,340.00",
      time: "4 Dec 2026, 10:24 UTC",
    },
  ],
});
export function depositBreakdown(amount: number, rules: Rules) {
  const fee = round((amount * rules.feePercent) / 100);
  return { deposit: amount, fee, allocation: round(amount - fee) };
}
export function depositError(amount: number, rules: Rules) {
  return !Number.isFinite(amount) || amount < rules.minimumUSD * rules.sampleZARPerUSD
    ? `Minimum deposit is ${currency(rules.minimumUSD * rules.sampleZARPerUSD)} (US$${rules.minimumUSD}, sample conversion).`
    : null;
}
export function balances(s: FinanceState) {
  const deposits = s.payments.filter(
    (p) => p.kind === "Advertising deposit" && p.status === "Settled",
  );
  const funded = round(deposits.reduce((n, p) => n + p.amount, 0));
  const fees = round(deposits.reduce((n, p) => n + p.fee, 0));
  const spend = round(s.campaigns.reduce((n, c) => n + c.spent, 0));
  const returned = round(
    s.payments
      .filter((p) => ["Withdrawal", "Refund"].includes(p.kind) && p.status === "Settled")
      .reduce((n, p) => n + p.amount, 0),
  );
  const pending = round(
    s.payments
      .filter((p) => ["Withdrawal", "Refund"].includes(p.kind) && p.status === "Pending")
      .reduce((n, p) => n + p.amount, 0),
  );
  const allocation = round(funded - fees);
  const balance = round(allocation - spend - returned);
  const reserved = s.settled ? 0 : Math.min(4000, Math.max(0, round(balance - pending)));
  return {
    funded,
    fees,
    allocation,
    spend,
    returned,
    pending,
    reserved,
    balance,
    available: round(balance - reserved - pending),
  };
}
export function withdrawalError(s: FinanceState, amount: number) {
  if (s.campaigns.some((c) => c.status === "Active") || !s.settled)
    return "Pause active campaigns and settle outstanding advertising before requesting funds.";
  if (!Number.isFinite(amount) || amount <= 0 || amount > balances(s).available)
    return "Enter a positive amount within your available allocation.";
  return null;
}
export function canAct(role: Role, action: "funds" | "access" | "config" | "operations") {
  return role === "Administrator" || (role === "Finance" && action === "funds");
}
export function planPrice(plan: Plan) {
  return plans.find((p) => p.name === plan)?.price ?? 0;
}
