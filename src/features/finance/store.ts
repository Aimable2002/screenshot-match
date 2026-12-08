import { useSyncExternalStore } from "react";
import {
  balances,
  canAct,
  depositBreakdown,
  depositError,
  initialFinance,
  withdrawalError,
  type FinanceState,
  type Payment,
  type Plan,
  type Role,
  type Rules,
} from "./model";
let state = initialFinance();
const serverState = state;
const listeners = new Set<() => void>();
function update(next: FinanceState) {
  state = next;
  listeners.forEach((fn) => fn());
}
export const financeSnapshot = () => state;
export const useFinance = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    financeSnapshot,
    () => serverState,
  );
function log(s: FinanceState, action: string, actor: string, reason: string): FinanceState {
  return {
    ...s,
    audit: [
      {
        id: crypto.randomUUID(),
        action,
        actor,
        reason,
        time: new Date().toLocaleString("en-GB", { timeZone: "UTC" }) + " UTC",
      },
      ...s.audit,
    ],
  };
}
function addPayment(p: Payment) {
  update(
    log(
      { ...state, payments: [p, ...state.payments] },
      `${p.kind} · ${p.id}`,
      "Customer · Thandi",
      p.reference,
    ),
  );
}
const id = () => `SIM-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
export const financeActions = {
  deposit(amount: number, fail = false) {
    const error = depositError(amount, state.rules);
    if (error) return error;
    const b = depositBreakdown(amount, state.rules);
    addPayment({
      id: id(),
      date: "8 Dec 2026",
      kind: "Advertising deposit",
      amount,
      fee: b.fee,
      status: fail ? "Failed" : "Settled",
      reference: fail
        ? "Simulated decline · no allocation"
        : "Simulated card payment · no real charge",
    });
    return fail ? "Payment declined in the simulation. No allocation was added." : null;
  },
  toggleCampaign(cid: string) {
    update({
      ...state,
      settled: false,
      campaigns: state.campaigns.map((c) =>
        c.id === cid ? { ...c, status: c.status === "Active" ? "Paused" : "Active" } : c,
      ),
    });
  },
  settle() {
    update(
      log(
        {
          ...state,
          settled: true,
          campaigns: state.campaigns.map((c) => ({ ...c, status: "Paused" })),
        },
        "Advertising paused and settled",
        "Customer · Thandi",
        "Sample spend finalised; R4,000 reservation released. No provider contacted.",
      ),
    );
  },
  withdraw(amount: number, kind: "Withdrawal" | "Refund") {
    const e = withdrawalError(state, amount);
    if (e) return e;
    addPayment({
      id: id(),
      date: "8 Dec 2026",
      kind,
      amount,
      fee: 0,
      status: "Pending",
      reference: "Manual review · 2–3 business days · no real transfer",
    });
    return null;
  },
  plan(plan: Plan) {
    update(
      log(
        { ...state, plan, cancelling: false },
        `Plan changed to ${plan}`,
        "Customer · Thandi",
        "Effective next renewal, 1 Jan 2027; no charge.",
      ),
    );
  },
  cancel() {
    update(
      log(
        { ...state, cancelling: !state.cancelling },
        state.cancelling ? "Subscription resumed" : "Cancellation scheduled",
        "Customer · Thandi",
        "Benefits remain through 31 Dec 2026.",
      ),
    );
  },
  credits() {
    addPayment({
      id: id(),
      date: "8 Dec 2026",
      kind: "AI credits",
      amount: state.rules.aiTopupPrice,
      fee: 0,
      status: "Settled",
      reference: `${state.rules.aiTopupUnits} prepaid AI credits · simulated`,
    });
    update({ ...state, paidCredits: state.paidCredits + state.rules.aiTopupUnits });
  },
  preferences(email: string, company: string, taxId: string, method: string) {
    update(
      log(
        { ...state, email, company, taxId, paymentMethod: method },
        "Billing preferences updated",
        "Customer · Thandi",
        "Sample billing profile updated.",
      ),
    );
  },
  configure(rules: Rules, role: Role, reason: string) {
    if (!canAct(role, "config")) return "Administrator permission required.";
    if (!reason.trim()) return "Add a reason for the audit history.";
    if (
      !Number.isFinite(rules.feePercent) ||
      rules.feePercent < 0 ||
      rules.feePercent >= 100 ||
      !Number.isFinite(rules.minimumUSD) ||
      rules.minimumUSD <= 0 ||
      Object.values(rules.allowances).some((n) => !Number.isFinite(n) || n <= 0) ||
      rules.aiTopupPrice <= 0 ||
      rules.aiTopupUnits <= 0
    )
      return "Enter valid positive limits and a fee below 100%.";
    update(log({ ...state, rules }, "Platform configuration changed", role, reason));
    return null;
  },
  review(pid: string, approve: boolean, role: Role, reason: string) {
    if (!canAct(role, "funds")) return "Finance permission required.";
    if (!reason.trim()) return "Add a review reason.";
    const p = state.payments.find((p) => p.id === pid);
    if (!p || p.status !== "Pending") return "This request is no longer pending.";
    if (approve && (!state.settled || state.campaigns.some((c) => c.status === "Active")))
      return "Outstanding advertising must be paused and settled.";
    update(
      log(
        {
          ...state,
          payments: state.payments.map((p) =>
            p.id === pid ? { ...p, status: approve ? "Settled" : "Rejected" } : p,
          ),
        },
        `${approve ? "Approved" : "Rejected"} ${pid}`,
        role,
        reason + " · simulated only",
      ),
    );
    return null;
  },
  auditAction(action: string, role: Role, permission: "access" | "operations", reason: string) {
    if (!canAct(role, permission)) return "Administrator permission required.";
    if (!reason.trim()) return "Add an audit reason.";
    update(log(state, action, role, reason));
    return null;
  },
};
export const currentWallet = () => {
  const b = balances(state);
  return { ...b, fees: b.fees };
};
