import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  ShieldCheck,
  CreditCard,
  Wallet,
  Sparkles,
  Receipt,
  Check,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Brand } from "@/features/agent/brand";
import { plans } from "@/features/agent/mock-data";
import {
  balances,
  currency,
  depositBreakdown,
  depositError,
  planPrice,
  withdrawalError,
  type Payment,
  type Plan,
} from "./model";
import { useFinance, financeActions } from "./store";
import {
  Field,
  Modal,
  PaymentDetail,
  PaymentTable,
  SearchField,
  Section,
  Stat,
  Status,
} from "./ui";
const tabs = [
  { name: "Advertising funds", icon: Wallet },
  { name: "Plan & AI usage", icon: Sparkles },
  { name: "Payment history", icon: Receipt },
  { name: "Billing preferences", icon: CreditCard },
];
export function Billing() {
  const s = useFinance(),
    b = balances(s);
  const [tab, setTab] = useState("Advertising funds");
  const [modal, setModal] = useState<"deposit" | "withdraw" | "credits" | "plan" | "cancel" | null>(
    null,
  );
  const [amount, setAmount] = useState("1000");
  const [kind, setKind] = useState<"Withdrawal" | "Refund">("Withdrawal");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [decline, setDecline] = useState(false);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [nextPlan, setNextPlan] = useState<Plan>("Scale");
  const [email, setEmail] = useState(s.email);
  const [company, setCompany] = useState(s.company);
  const [taxId, setTaxId] = useState(s.taxId);
  const [method, setMethod] = useState(s.paymentMethod);
  const open = (v: typeof modal) => {
    setError("");
    setDecline(false);
    setModal(v);
  };
  const confirm = async () => {
    setError("");
    if (modal === "deposit") {
      const e = depositError(Number(amount), s.rules);
      if (e) {
        setError(e);
        return;
      }
    }
    if (modal === "withdraw") {
      const e = withdrawalError(s, Number(amount));
      if (e) {
        setError(e);
        return;
      }
    }
    setBusy(true);
    await new Promise((r) => setTimeout(r, 650));
    let e: string | null = null;
    if (modal === "deposit") e = financeActions.deposit(Number(amount), decline);
    if (modal === "withdraw") e = financeActions.withdraw(Number(amount), kind);
    if (modal === "credits") financeActions.credits();
    if (modal === "plan") financeActions.plan(nextPlan);
    if (modal === "cancel") financeActions.cancel();
    setBusy(false);
    if (e) {
      setError(e);
      return;
    }
    setModal(null);
    setNotice(
      modal === "withdraw"
        ? `${kind} request pending manual review. No real funds moved.`
        : "Sample billing updated. No real payment was taken.",
    );
  };
  const allocation = depositBreakdown(Number(amount) || 0, s.rules);
  const allowance = s.rules.allowances[s.plan];
  return (
    <div className="billing-shell">
      <header className="billing-header">
        <Brand />
        <Button variant="ghost" asChild>
          <Link to="/">
            <ArrowLeft />
            Back to agent
          </Link>
        </Button>
      </header>
      <main className="billing-main">
        <div className="fin-page-heading">
          <div>
            <p className="fin-eyebrow">BLOOM & BREW / ACCOUNT</p>
            <h1>Billing & payments</h1>
            <p>Your growth, accounted for.</p>
          </div>
          <span className="demo-badge">PROTOTYPE</span>
        </div>
        <nav className="fin-tabs" aria-label="Billing navigation">
          {tabs.map((t) => (
            <Button
              key={t.name}
              variant="ghost"
              className={tab === t.name ? "selected" : ""}
              onClick={() => setTab(t.name)}
            >
              <t.icon />
              {t.name}
            </Button>
          ))}
        </nav>
        {notice && (
          <div className="fin-notice" role="status">
            <Check size={16} />
            {notice}
          </div>
        )}
        {tab === "Advertising funds" && (
          <>
            <div className="funds-head">
              <div>
                <p className="fin-eyebrow">AVAILABLE FOR ADVERTISING</p>
                <div className="fin-balance">{currency(b.available)}</div>
                <p className="text-muted-foreground">
                  Your money, separate from your Kaliza subscription.
                </p>
              </div>
              <div className="fin-actions">
                <Button onClick={() => open("deposit")}>
                  <Plus />
                  Add funds
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setAmount(String(b.available));
                    open("withdraw");
                  }}
                >
                  Request funds
                </Button>
              </div>
            </div>
            <div className="fin-stats">
              <Stat
                label="Campaign reservations"
                value={currency(b.reserved)}
                note="Not yet spent"
              />
              <Stat
                label="Advertising expenditure"
                value={currency(b.spend)}
                note="Actual sample campaign spend"
              />
              <Stat
                label="Pending returns"
                value={currency(b.pending)}
                note="Held for manual review"
              />
              <Stat
                label="Wallet balance"
                value={currency(b.balance)}
                note="Available + reserved + pending"
              />
            </div>
            <Section title="Where your money goes">
              <div className="fin-flow">
                {[
                  ["Total deposits", b.funded],
                  ["Management fees", b.fees],
                  ["Advertising allocation", b.allocation],
                  ["Returned funds", b.returned],
                ].map(([label, n]) => (
                  <div key={String(label)}>
                    <span>{label}</span>
                    <strong>{currency(Number(n))}</strong>
                  </div>
                ))}
              </div>
              <p className="fin-caption">
                {s.rules.feePercent}% management fee on each funded budget, not on advertising
                spend. Allocation − expenditure − returned funds = wallet balance.
              </p>
            </Section>
            <Section
              title="Campaign allocations"
              action={<Status>{s.settled ? "Settled" : "Outstanding activity"}</Status>}
            >
              <div className="fin-table-scroll">
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Status</th>
                      <th>Budget</th>
                      <th>Spent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.campaigns.map((c) => (
                      <tr key={c.id}>
                        <td>{c.name}</td>
                        <td>
                          <Status>{c.status}</Status>
                        </td>
                        <td>{currency(c.budget)}</td>
                        <td>{currency(c.spent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="fin-caption">
                {currency(b.reserved)} is reserved across campaign proposals until advertising is
                settled.
              </p>
              {!s.settled && (
                <Button
                  variant="outline"
                  className="mt-4"
                  onClick={() => {
                    financeActions.settle();
                    setNotice(
                      "Sample campaigns paused and expenditure settled. Reservations released; no real campaign changed.",
                    );
                  }}
                >
                  <ShieldCheck />
                  Pause & settle sample advertising
                </Button>
              )}
            </Section>
            <Section
              title="Recent activity"
              action={
                <Button variant="link" onClick={() => setTab("Payment history")}>
                  All transactions
                  <ArrowRight />
                </Button>
              }
            >
              <PaymentTable payments={s.payments.slice(0, 3)} onSelect={setPayment} />
            </Section>
          </>
        )}
        {tab === "Plan & AI usage" && (
          <>
            <Section title="Your subscription">
              <div className="fin-subscription">
                <div>
                  <Status>{s.cancelling ? "Cancellation scheduled" : "Active"}</Status>
                  <h3>{s.plan} plan</h3>
                  <p>
                    {currency(planPrice(s.plan))} / month ·{" "}
                    {s.cancelling ? "Ends 31 Dec 2026" : "Renews 1 Jan 2027"}
                  </p>
                  <p className="fin-caption">
                    {plans.find((p) => p.name === s.plan)?.features.join(" · ")}
                  </p>
                </div>
                <div className="fin-actions">
                  <Button onClick={() => open("plan")}>
                    Change plan
                    <ArrowRight />
                  </Button>
                  <Button variant="ghost" onClick={() => open("cancel")}>
                    {s.cancelling ? "Resume subscription" : "Cancel subscription"}
                  </Button>
                </div>
              </div>
            </Section>
            <Section title="AI allowance">
              <div className="fin-stats">
                <Stat label="Included each month" value={`${allowance} credits`} />
                <Stat label="Used this month" value={`${s.used} credits`} />
                <Stat
                  label="Included remaining"
                  value={`${Math.max(0, allowance - s.used)} credits`}
                />
                <Stat label="Prepaid top-ups" value={`${s.paidCredits} credits`} />
              </div>
              <progress
                className="fin-progress"
                value={Math.min(s.used, allowance)}
                max={allowance}
              />
              <div className="fin-section-head mt-4">
                <p className="fin-caption">
                  Included credits reset on 1 Jan. Prepaid credits carry forward. No automatic
                  overage charges.
                </p>
                <Button variant="outline" onClick={() => open("credits")}>
                  <Plus />
                  Buy AI credits
                </Button>
              </div>
            </Section>
            <Section title="Included benefits">
              <div className="fin-benefits">
                {plans
                  .find((p) => p.name === s.plan)
                  ?.features.map((f) => (
                    <p key={f}>
                      <Check size={16} />
                      {f}
                    </p>
                  ))}
              </div>
            </Section>
          </>
        )}
        {tab === "Payment history" && (
          <Section title="Payments & invoices">
            <div className="fin-filters">
              <SearchField value={search} onChange={setSearch} />
              <select
                aria-label="Payment type"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                {[
                  "All",
                  "Advertising deposit",
                  "Subscription",
                  "AI credits",
                  "Withdrawal",
                  "Refund",
                  "Failed",
                  "Pending",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </div>
            <PaymentTable
              payments={s.payments.filter(
                (p) =>
                  (filter === "All" || p.kind === filter || p.status === filter) &&
                  `${p.id} ${p.kind} ${p.reference}`.toLowerCase().includes(search.toLowerCase()),
              )}
              onSelect={setPayment}
            />
          </Section>
        )}
        {tab === "Billing preferences" && (
          <Section title="Billing details">
            <form
              className="fin-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^\S+@\S+\.\S+$/.test(email) || !company.trim()) {
                  setError("Enter a business name and valid billing email.");
                  return;
                }
                financeActions.preferences(email, company, taxId, method);
                setError("");
                setNotice("Sample billing preferences saved.");
              }}
            >
              <Field label="Business / invoice name" value={company} onChange={setCompany} />
              <Field label="Billing email" type="email" value={email} onChange={setEmail} />
              <Field label="Tax registration (optional)" value={taxId} onChange={setTaxId} />
              <label className="fin-field">
                <span>Sample payment method</span>
                <select value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option>Visa ending 4242</option>
                  <option>Bank transfer</option>
                </select>
              </label>
              <p className="fin-caption">
                No card or bank credentials are collected in this prototype.
              </p>
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
              <Button>Save preferences</Button>
            </form>
          </Section>
        )}
        <footer className="fin-footer">
          <ShieldCheck size={15} />
          Sample records only. No real payments, withdrawals or providers connected.
          <Link to="/admin">
            Admin console preview
            <ArrowRight size={14} />
          </Link>
        </footer>
      </main>
      {modal && (
        <Modal
          title={
            modal === "deposit"
              ? "Add advertising funds"
              : modal === "withdraw"
                ? "Request funds back"
                : modal === "credits"
                  ? "More room to think"
                  : modal === "plan"
                    ? "Choose your next chapter"
                    : s.cancelling
                      ? "Resume your plan"
                      : "Cancel your subscription"
          }
          description="Prototype confirmation · no real money will move."
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          {modal === "deposit" && (
            <>
              <Field
                label="Deposit amount (ZAR)"
                type="number"
                value={amount}
                onChange={setAmount}
              />
              <dl className="fin-dl">
                <dt>Deposit</dt>
                <dd>{currency(allocation.deposit)}</dd>
                <dt>Management fee ({s.rules.feePercent}%)</dt>
                <dd>{currency(allocation.fee)}</dd>
                <dt>Advertising allocation</dt>
                <dd>{currency(allocation.allocation)}</dd>
              </dl>
              <p className="fin-caption">
                Minimum US${s.rules.minimumUSD} ={" "}
                {currency(s.rules.minimumUSD * s.rules.sampleZARPerUSD)} at the fixed sample rate of
                R{s.rules.sampleZARPerUSD}/US$1. Not a live exchange rate.
              </p>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={decline}
                  onChange={(e) => setDecline(e.target.checked)}
                />
                Simulate a declined payment
              </label>
            </>
          )}
          {modal === "withdraw" && (
            <>
              <label className="fin-field">
                <span>Request type</span>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value === "Refund" ? "Refund" : "Withdrawal")}
                >
                  <option>Withdrawal</option>
                  <option>Refund</option>
                </select>
              </label>
              <Field label="Amount (ZAR)" type="number" value={amount} onChange={setAmount} />
              <p>
                Available: <strong>{currency(b.available)}</strong>
              </p>
              {withdrawalError(s, Number(amount)) && (
                <div className="fin-notice">{withdrawalError(s, Number(amount))}</div>
              )}
              <p className="fin-caption">
                Outstanding advertising must be paused and settled. Requests hold the amount pending
                manual review, normally 2–3 business days. Management fees are not reversed.
              </p>
            </>
          )}
          {modal === "credits" && (
            <>
              <div className="fin-detail-total">{s.rules.aiTopupUnits} AI credits</div>
              <p>{currency(s.rules.aiTopupPrice)} one-time · separate from advertising funds.</p>
            </>
          )}
          {modal === "plan" && (
            <>
              <label className="fin-field">
                <span>Monthly plan</span>
                <select
                  value={nextPlan}
                  onChange={(e) => {
                    const p = e.target.value;
                    if (p === "Starter" || p === "Growth" || p === "Scale") setNextPlan(p);
                  }}
                >
                  {plans.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} · {currency(p.price)} / month
                    </option>
                  ))}
                </select>
              </label>
              <p>{s.rules.allowances[nextPlan]} included AI credits per month.</p>
              <p className="fin-caption">
                New billing price starts 1 Jan 2027. Sample entitlements update immediately; no
                charge today.
              </p>
            </>
          )}
          {modal === "cancel" && (
            <p>
              {s.cancelling
                ? "Your plan will renew on 1 Jan 2027."
                : "Your benefits remain available until 31 Dec 2026. Advertising funds are unaffected; cancellation does not withdraw funds."}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button disabled={busy} onClick={() => void confirm()}>
            {busy ? (
              <>
                <RefreshCw className="animate-spin" />
                Processing simulation…
              </>
            ) : (
              <>
                <Check />
                Confirm {modal === "withdraw" ? "request" : "simulation"}
              </>
            )}
          </Button>
        </Modal>
      )}
      {payment && (
        <PaymentDetail
          payment={s.payments.find((p) => p.id === payment.id) ?? payment}
          company={s.company}
          onClose={() => setPayment(null)}
        />
      )}
    </div>
  );
}
