import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Download,
  Layers,
  LifeBuoy,
  LockKeyhole,
  Menu,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Brand } from "@/features/agent/brand";
import {
  balances,
  canAct,
  currency,
  planPrice,
  type Payment,
  type Plan,
  type Role,
} from "@/features/finance/model";
import { useFinance, financeActions } from "@/features/finance/store";
import {
  Field,
  Modal,
  PaymentDetail,
  PaymentTable,
  SearchField,
  Section,
  Stat,
  Status,
} from "@/features/finance/ui";
import { customers, initialTasks, initialTickets, intelligence } from "./data";
const navigation = [
  { name: "Overview", icon: Layers },
  { name: "Customers & plans", icon: Users },
  { name: "Money & payments", icon: Wallet },
  { name: "Agent & advertising", icon: Activity },
  { name: "AI economics", icon: Sparkles },
  { name: "Shared intelligence", icon: Layers },
  { name: "Support inbox", icon: LifeBuoy },
  { name: "Configuration", icon: Settings2 },
  { name: "Audit history", icon: ClipboardList },
];
interface Action {
  title: string;
  detail: string;
  permission: "funds" | "access" | "config" | "operations";
  run: (reason: string) => string | null;
}
export function AdminConsole() {
  const s = useFinance(),
    b = balances(s);
  const [page, setPage] = useState("Overview");
  const [role, setRole] = useState<Role>("Observer");
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [people, setPeople] = useState(customers);
  const [person, setPerson] = useState<(typeof customers)[number] | null>(null);
  const [tasks, setTasks] = useState(initialTasks);
  const [tickets, setTickets] = useState(initialTickets);
  const [insights, setInsights] = useState(intelligence);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [rules, setRules] = useState(s.rules);
  const [selectedPlan, setSelectedPlan] = useState<Plan>("Growth");
  const [period, setPeriod] = useState("December");
  const pending = s.payments.filter((p) => p.status === "Pending");
  const openTickets = tickets.filter((t) => t.status !== "Resolved");
  const errors = tasks.filter((t) => t.status === "Error");
  const goto = (name: string) => {
    setPage(name);
    setDrawer(false);
    setQuery("");
    setFilter("All");
    setNotice("");
  };
  const confirm = (a: Action) => {
    setAction(a);
    setReason("");
    setError("");
  };
  const execute = async () => {
    if (!action) return;
    if (!canAct(role, action.permission)) {
      setError("Your sample role does not have permission for this action.");
      return;
    }
    if (!reason.trim()) {
      setError("Add a reason for the audit history.");
      return;
    }
    setBusy(true);
    await new Promise((r) => setTimeout(r, 500));
    const e = action.run(reason);
    setBusy(false);
    if (e) {
      setError(e);
      return;
    }
    setAction(null);
    setNotice("Sample action completed and recorded in audit history. No live systems changed.");
  };
  const audit = (name: string, permission: "operations" | "access", reason: string) =>
    financeActions.auditAction(name, role, permission, reason);
  const filteredPeople = people
    .map((p) => (p.id === "CUS-1001" ? { ...p, plan: s.plan, usage: s.used } : p))
    .filter(
      (p) =>
        `${p.name} ${p.business} ${p.email} ${p.id}`.toLowerCase().includes(query.toLowerCase()) &&
        (filter === "All" || p.status === filter),
    );
  const revenue = people.reduce(
    (n, p) =>
      n + (p.status === "Active" ? planPrice((p.id === "CUS-1001" ? s.plan : p.plan) as Plan) : 0),
    0,
  );
  return (
    <div className="admin-shell">
      {drawer && <div className="drawer-shade" onClick={() => setDrawer(false)} />}
      <aside className={`admin-sidebar ${drawer ? "open" : ""}`}>
        <div className="flex justify-between items-center">
          <Brand />
          <Button
            className="mobile-only"
            variant="ghost"
            size="icon"
            aria-label="Close admin navigation"
            onClick={() => setDrawer(false)}
          >
            <X />
          </Button>
        </div>
        <p className="admin-caption">OPERATIONS CONSOLE</p>
        <div className="admin-environment">
          <span className="dot" />
          Prototype environment
        </div>
        <nav aria-label="Admin navigation">
          {navigation.map((n) => (
            <Button
              key={n.name}
              variant="ghost"
              className={`admin-nav-item ${page === n.name ? "active" : ""}`}
              onClick={() => goto(n.name)}
            >
              <n.icon />
              {n.name}
              {n.name === "Support inbox" && <span className="ml-auto">{openTickets.length}</span>}
            </Button>
          ))}
        </nav>
        <div className="admin-side-bottom">
          <ShieldCheck size={18} />
          <div>
            <strong>Internal workspace</strong>
            <p>Sample data · no live access</p>
          </div>
        </div>
        <Button variant="ghost" className="justify-start" asChild>
          <Link to="/">
            <ArrowLeft />
            Customer workspace
          </Link>
        </Button>
      </aside>
      <main className="admin-main">
        <header className="admin-header">
          <div className="flex items-center gap-2">
            <Button
              className="mobile-only"
              variant="ghost"
              size="icon"
              aria-label="Open admin navigation"
              onClick={() => setDrawer(true)}
            >
              <Menu />
            </Button>
            <span>
              Kaliza <span className="text-muted-foreground">/ Operations /</span> {page}
            </span>
          </div>
          <label className="admin-role">
            <LockKeyhole size={14} />
            <select
              aria-label="Sample admin role"
              value={role}
              onChange={(e) => {
                const r = e.target.value;
                if (r === "Observer" || r === "Finance" || r === "Administrator") setRole(r);
              }}
            >
              <option>Observer</option>
              <option>Finance</option>
              <option>Administrator</option>
            </select>
          </label>
        </header>
        <div className="admin-content">
          <div className="fin-page-heading">
            <div>
              <p className="fin-eyebrow">KALIZA OPERATIONS</p>
              <h1>{page === "Overview" ? "The operating picture" : page}</h1>
              <p>
                {page === "Overview"
                  ? "Tuesday, 8 December 2026 · All times UTC"
                  : "Platform-wide sample records and controlled actions."}
              </p>
            </div>
            <span className="demo-badge">PROTOTYPE</span>
          </div>
          <div className="admin-prototype-note">
            <LockKeyhole size={14} />
            Role selector demonstrates permissions only. This preview has no authentication or
            private customer data.
          </div>
          {notice && (
            <div className="fin-notice" role="status">
              <Check size={16} />
              {notice}
            </div>
          )}
          {page === "Overview" && (
            <>
              <div className="fin-stats">
                <Stat
                  label="Active subscriptions"
                  value={String(people.filter((p) => p.status === "Active").length)}
                  note="1 past due · 1 trial"
                />
                <Stat
                  label="Monthly subscription revenue"
                  value={currency(revenue)}
                  note="Excludes advertising deposits"
                />
                <Stat
                  label="Customer advertising funds"
                  value={currency(b.balance)}
                  note="Bloom & Brew sample ledger"
                />
                <Stat
                  label="Operations requiring attention"
                  value={String(errors.length + openTickets.length + pending.length)}
                  note="Errors, support and fund requests"
                />
              </div>
              <Section
                title="Needs a decision"
                action={
                  <span className="fin-caption">
                    {errors.length + openTickets.length + pending.length} open items
                  </span>
                }
              >
                <div className="admin-attention">
                  {[
                    {
                      title: `${pending.length} fund requests awaiting review`,
                      detail: "Validate settlement before any return is approved.",
                      to: "Money & payments",
                      icon: Wallet,
                    },
                    {
                      title: `${errors.length} agent execution errors`,
                      detail: "One expired Meta connection; one retryable generation.",
                      to: "Agent & advertising",
                      icon: Activity,
                    },
                    {
                      title: `${openTickets.length} customer support issues`,
                      detail: "Connection health and subscription payment assistance.",
                      to: "Support inbox",
                      icon: LifeBuoy,
                    },
                  ].map((item) => (
                    <Button variant="ghost" key={item.to} onClick={() => goto(item.to)}>
                      <item.icon />
                      <span>
                        <strong>{item.title}</strong>
                        <small>{item.detail}</small>
                      </span>
                      <ArrowRight className="ml-auto" />
                    </Button>
                  ))}
                </div>
              </Section>
              <div className="admin-two-col">
                <Section title="Revenue, not advertising spend">
                  <div className="admin-revenue-row">
                    <span>Subscription payments · December</span>
                    <strong>
                      {currency(
                        s.payments
                          .filter((p) => p.kind === "Subscription" && p.status === "Settled")
                          .reduce((n, p) => n + p.amount, 0),
                      )}
                    </strong>
                  </div>
                  <div className="admin-revenue-row">
                    <span>Advertising management fees</span>
                    <strong>{currency(b.fees)}</strong>
                  </div>
                  <div className="admin-revenue-row">
                    <span>Prepaid AI purchases</span>
                    <strong>
                      {currency(
                        s.payments
                          .filter((p) => p.kind === "AI credits" && p.status === "Settled")
                          .reduce((n, p) => n + p.amount, 0),
                      )}
                    </strong>
                  </div>
                  <p className="fin-caption mt-4">
                    Actual receipts from the Bloom & Brew ledger. Customer deposits and advertising
                    expenditure are never counted as Kaliza revenue.
                  </p>
                </Section>
                <Section title="Platform health">
                  <div className="admin-health">
                    <span>Agent execution</span>
                    <Status>{errors.length ? "Error" : "Healthy"}</Status>
                  </div>
                  <div className="admin-health">
                    <span>Meta connections</span>
                    <span>2 healthy / 5 businesses</span>
                  </div>
                  <div className="admin-health">
                    <span>Intelligence generation</span>
                    <span>
                      {insights.filter((i) => i.quality === "Review needed").length} batch awaiting
                      review
                    </span>
                  </div>
                  <div className="admin-health">
                    <span>Payments</span>
                    <Status>Simulation only</Status>
                  </div>
                </Section>
              </div>
              <Section title="Recent operational history">
                {s.audit.slice(0, 3).map((a) => (
                  <div className="admin-audit-row" key={a.id}>
                    <ShieldCheck size={16} />
                    <div>
                      <strong>{a.action}</strong>
                      <small>
                        {a.actor} · {a.time}
                      </small>
                    </div>
                    <p>{a.reason}</p>
                  </div>
                ))}
              </Section>
            </>
          )}
          {page === "Customers & plans" && (
            <Section
              title="Customer directory"
              action={
                <span className="fin-caption">5 businesses · 3 registrations this month</span>
              }
            >
              <div className="fin-filters">
                <SearchField
                  value={query}
                  onChange={setQuery}
                  label="Search customers or businesses"
                />
                <select
                  aria-label="Account status"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  {["All", "Active", "Past due", "Trial", "Suspended"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
              <div className="fin-table-scroll">
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th>Customer / business</th>
                      <th>Plan</th>
                      <th>Account</th>
                      <th>Registered</th>
                      <th>Meta</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPeople.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <strong>{p.business}</strong>
                          <small>
                            {p.name} · {p.email}
                          </small>
                        </td>
                        <td>{p.plan}</td>
                        <td>
                          <Status>{p.status}</Status>
                        </td>
                        <td>{p.registered}</td>
                        <td>{p.meta}</td>
                        <td>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`View ${p.business}`}
                            onClick={() => setPerson(p)}
                          >
                            <ChevronRight />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredPeople.length && (
                  <div className="fin-empty">No customers match these filters.</div>
                )}
              </div>
            </Section>
          )}
          {page === "Money & payments" && (
            <>
              <div className="fin-stats">
                <Stat
                  label="Customer deposits"
                  value={currency(b.funded)}
                  note="Not Kaliza revenue"
                />
                <Stat
                  label="Management revenue"
                  value={currency(b.fees)}
                  note="Fee on funded budget"
                />
                <Stat
                  label="Reserved / pending"
                  value={currency(b.reserved + b.pending)}
                  note="Customer liabilities"
                />
                <Stat
                  label="Reconciliation difference"
                  value={currency(b.funded - b.fees - b.spend - b.returned - b.balance)}
                  note="Ledger matches allocation"
                />
              </div>
              <Section title="Funds reconciliation">
                <div className="fin-flow">
                  {[
                    ["Available", b.available],
                    ["Reserved", b.reserved],
                    ["Pending returns", b.pending],
                    ["Actual expenditure", b.spend],
                    ["Returned", b.returned],
                  ].map(([t, n]) => (
                    <div key={String(t)}>
                      <span>{t}</span>
                      <strong>{currency(Number(n))}</strong>
                    </div>
                  ))}
                </div>
                <p className="fin-caption">
                  Bloom & Brew ledger · customer funds separate from Kaliza earnings. Verification
                  reference, fee and allocation are available on each deposit.
                </p>
              </Section>
              <Section title="Payments & return requests">
                <div className="fin-filters">
                  <SearchField value={query} onChange={setQuery} />
                  <select
                    aria-label="Admin payment status"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    {["All", "Pending", "Failed", "Settled", "Rejected"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    onClick={() => {
                      const blob = new Blob(
                        [
                          "id,type,amount,fee,status\n" +
                            s.payments
                              .map((p) => `${p.id},${p.kind},${p.amount},${p.fee},${p.status}`)
                              .join("\n"),
                        ],
                        { type: "text/csv" },
                      );
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "kaliza-sample-ledger.csv";
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    <Download />
                    Export ledger
                  </Button>
                </div>
                <PaymentTable
                  payments={s.payments.filter(
                    (p) =>
                      (filter === "All" || p.status === filter) &&
                      `${p.id} ${p.kind}`.toLowerCase().includes(query.toLowerCase()),
                  )}
                  onSelect={setPayment}
                />
              </Section>
            </>
          )}
          {page === "Agent & advertising" && (
            <>
              <div className="fin-stats">
                <Stat label="Sample tasks" value={String(tasks.length)} />
                <Stat label="Execution errors" value={String(errors.length)} />
                <Stat label="Awaiting customer approval" value="1" />
                <Stat label="Healthy Meta connections" value="2 of 5" />
              </div>
              <Section title="Execution queue">
                <div className="fin-filters">
                  <SearchField value={query} onChange={setQuery} label="Search agent tasks" />
                  <select
                    aria-label="Task status"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    {["All", "Error", "Completed", "Awaiting approval", "Needs reconnect"].map(
                      (x) => (
                        <option key={x}>{x}</option>
                      ),
                    )}
                  </select>
                </div>
                {tasks
                  .filter(
                    (t) =>
                      (filter === "All" || t.status === filter) &&
                      `${t.task} ${t.business}`.toLowerCase().includes(query.toLowerCase()),
                  )
                  .map((t) => (
                    <div className="admin-task" key={t.id}>
                      <div>
                        <div className="flex gap-3 items-center flex-wrap">
                          <strong>{t.task}</strong>
                          <Status>{t.status}</Status>
                        </div>
                        <small>
                          {t.business} · {t.id} · {t.time}
                        </small>
                        <p>{t.detail}</p>
                      </div>
                      {t.status === "Error" && (
                        <Button
                          variant="outline"
                          disabled={!canAct(role, "operations")}
                          onClick={() =>
                            confirm({
                              title: "Retry sample task",
                              detail: t.detail,
                              permission: "operations",
                              run: (r) => {
                                const e = audit(`Retry ${t.id}`, "operations", r);
                                if (!e)
                                  setTasks((ts) =>
                                    ts.map((x) =>
                                      x.id === t.id
                                        ? {
                                            ...x,
                                            status:
                                              t.id === "TASK-2841"
                                                ? "Needs reconnect"
                                                : "Completed",
                                            detail:
                                              t.id === "TASK-2841"
                                                ? "Retry blocked: customer must reconnect Meta. No credentials refreshed."
                                                : "Sample retry succeeded; generation completed. No advertisement launched.",
                                          }
                                        : x,
                                    ),
                                  );
                                return e;
                              },
                            })
                          }
                        >
                          <RefreshCw />
                          Retry
                        </Button>
                      )}
                    </div>
                  ))}
                {!tasks.some(
                  (t) =>
                    (filter === "All" || t.status === filter) &&
                    `${t.task} ${t.business}`.toLowerCase().includes(query.toLowerCase()),
                ) && <div className="fin-empty">No tasks match these filters.</div>}
              </Section>
              <Section title="Advertising connections">
                {people.map((p) => (
                  <div className="admin-health" key={p.id}>
                    <span>{p.business}</span>
                    <span>{p.meta}</span>
                  </div>
                ))}
                <p className="fin-caption mt-4">
                  No provider connected. Failed synchronization never implies a campaign was paused
                  or stopped.
                </p>
              </Section>
            </>
          )}
          {page === "AI economics" && (
            <>
              <div className="fin-section-head">
                <h2 className="text-lg">Usage & unit economics</h2>
                <select
                  aria-label="AI reporting period"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                >
                  <option>December</option>
                  <option>November</option>
                </select>
              </div>
              <div className="fin-stats mt-5">
                <Stat
                  label="Customer AI usage"
                  value={
                    String(
                      period === "December"
                        ? people.reduce((n, p) => n + (p.id === "CUS-1001" ? s.used : p.usage), 0)
                        : 1648,
                    ) + " credits"
                  }
                />
                <Stat
                  label="Sample provider cost"
                  value={currency(period === "December" ? 286.4 : 241.8)}
                  note="Internal only · illustrative"
                />
                <Stat
                  label="AI top-up receipts"
                  value={currency(
                    s.payments
                      .filter((p) => p.kind === "AI credits" && p.status === "Settled")
                      .reduce((n, p) => n + p.amount, 0),
                  )}
                  note="Included AI funded by plans"
                />
                <Stat
                  label="Cost per used credit"
                  value={currency(period === "December" ? 286.4 / 1835 : 241.8 / 1648)}
                  note="Not a customer price"
                />
              </div>
              <Section title="Allowance monitoring">
                <div className="fin-table-scroll">
                  <table className="fin-table">
                    <thead>
                      <tr>
                        <th>Business</th>
                        <th>Plan</th>
                        <th>Used / included</th>
                        <th>Utilization</th>
                      </tr>
                    </thead>
                    <tbody>
                      {people.map((p) => {
                        const plan = (p.id === "CUS-1001" ? s.plan : p.plan) as Plan;
                        const used = p.id === "CUS-1001" ? s.used : p.usage;
                        const allowance = s.rules.allowances[plan];
                        return (
                          <tr key={p.id}>
                            <td>{p.business}</td>
                            <td>{plan}</td>
                            <td>
                              {used} / {allowance}
                            </td>
                            <td>
                              <progress
                                className="fin-progress"
                                max={allowance}
                                value={Math.min(used, allowance)}
                              />
                              <small>{Math.round((used / allowance) * 100)}%</small>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="fin-caption mt-4">
                  Provider cost is a separate sample dataset, not a charge against customer
                  advertising funds. Included allowance, prepaid credit revenue and provider cost
                  remain distinct.
                </p>
              </Section>
            </>
          )}
          {page === "Shared intelligence" && (
            <Section title="Aggregated intelligence batches">
              <p className="fin-caption mb-5">
                Sample anonymized cohorts · minimum 10 businesses · observations remain distinct
                from hypotheses.
              </p>
              {insights.map((i) => (
                <div className="admin-task" key={i.id}>
                  <div>
                    <strong>{i.title}</strong>
                    <small>
                      {i.id} · {i.source} · {i.observations} observations
                    </small>
                    <p>{i.detail}</p>
                    <Status>{i.quality}</Status>
                  </div>
                  {i.quality === "Review needed" && (
                    <Button
                      variant="outline"
                      disabled={!canAct(role, "operations")}
                      onClick={() =>
                        confirm({
                          title: "Approve intelligence batch",
                          detail:
                            "Approve the sample data quality review. No intelligence will be published to real customers.",
                          permission: "operations",
                          run: (r) => {
                            const e = audit(`Quality approved ${i.id}`, "operations", r);
                            if (!e)
                              setInsights((xs) =>
                                xs.map((x) => (x.id === i.id ? { ...x, quality: "Approved" } : x)),
                              );
                            return e;
                          },
                        })
                      }
                    >
                      <Check />
                      Approve quality
                    </Button>
                  )}
                </div>
              ))}
            </Section>
          )}
          {page === "Support inbox" && (
            <Section title="Customer issues">
              <div className="fin-filters">
                <SearchField value={query} onChange={setQuery} label="Search support issues" />
                <select
                  aria-label="Support status"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option>All</option>
                  <option>Open</option>
                  <option>Resolved</option>
                </select>
              </div>
              {tickets
                .filter(
                  (t) =>
                    (filter === "All" || t.status === filter) &&
                    `${t.title} ${t.business}`.toLowerCase().includes(query.toLowerCase()),
                )
                .map((t) => (
                  <div className="admin-task" key={t.id}>
                    <div>
                      <div className="flex gap-3 items-center flex-wrap">
                        <strong>{t.title}</strong>
                        <Status>{t.status}</Status>
                      </div>
                      <small>
                        {t.id} · {t.business} · {t.priority} priority
                      </small>
                      <p>{t.detail}</p>
                    </div>
                    <Button
                      variant="outline"
                      disabled={!canAct(role, "operations")}
                      onClick={() =>
                        confirm({
                          title: t.status === "Resolved" ? "Reopen issue" : "Resolve issue",
                          detail: t.title,
                          permission: "operations",
                          run: (r) => {
                            const e = audit(
                              `${t.status === "Resolved" ? "Reopened" : "Resolved"} ${t.id}`,
                              "operations",
                              r,
                            );
                            if (!e)
                              setTickets((ts) =>
                                ts.map((x) =>
                                  x.id === t.id
                                    ? {
                                        ...x,
                                        status: t.status === "Resolved" ? "Open" : "Resolved",
                                      }
                                    : x,
                                ),
                              );
                            return e;
                          },
                        })
                      }
                    >
                      {t.status === "Resolved" ? "Reopen" : "Resolve"}
                    </Button>
                  </div>
                ))}
              {!tickets.some(
                (t) =>
                  (filter === "All" || t.status === filter) &&
                  `${t.title} ${t.business}`.toLowerCase().includes(query.toLowerCase()),
              ) && <div className="fin-empty">No support issues match these filters.</div>}
            </Section>
          )}
          {page === "Configuration" && (
            <Section
              title="Financial rules & entitlements"
              action={<Status>{role === "Administrator" ? "Editable" : "Read only"}</Status>}
            >
              <form
                className="fin-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  confirm({
                    title: "Apply platform configuration",
                    detail: `Management fee ${s.rules.feePercent}% → ${rules.feePercent}%. Minimum US$${rules.minimumUSD}. Changes affect new deposits only; historical fees remain unchanged.`,
                    permission: "config",
                    run: (r) => financeActions.configure(rules, role, r),
                  });
                }}
              >
                <Field
                  label="Management fee (%)"
                  type="number"
                  value={String(rules.feePercent)}
                  onChange={(v) => setRules({ ...rules, feePercent: Number(v) })}
                />
                <Field
                  label="Minimum deposit (USD reference)"
                  type="number"
                  value={String(rules.minimumUSD)}
                  onChange={(v) => setRules({ ...rules, minimumUSD: Number(v) })}
                />
                <p className="fin-caption">
                  Fixed prototype conversion R{s.rules.sampleZARPerUSD}/US$1. Manual withdrawals:
                  2–3 business days, after advertising settlement.
                </p>
                <label className="fin-field">
                  <span>Plan allowance</span>
                  <select
                    value={selectedPlan}
                    onChange={(e) => {
                      const p = e.target.value;
                      if (p === "Starter" || p === "Growth" || p === "Scale") setSelectedPlan(p);
                    }}
                  >
                    <option>Starter</option>
                    <option>Growth</option>
                    <option>Scale</option>
                  </select>
                </label>
                <Field
                  label={`${selectedPlan} monthly AI credits`}
                  type="number"
                  value={String(rules.allowances[selectedPlan])}
                  onChange={(v) =>
                    setRules({
                      ...rules,
                      allowances: { ...rules.allowances, [selectedPlan]: Number(v) },
                    })
                  }
                />
                <Field
                  label="AI top-up price (ZAR)"
                  type="number"
                  value={String(rules.aiTopupPrice)}
                  onChange={(v) => setRules({ ...rules, aiTopupPrice: Number(v) })}
                />
                <Field
                  label="Credits per top-up"
                  type="number"
                  value={String(rules.aiTopupUnits)}
                  onChange={(v) => setRules({ ...rules, aiTopupUnits: Number(v) })}
                />
                <Button disabled={!canAct(role, "config")}>
                  <ShieldCheck />
                  Review configuration changes
                </Button>
              </form>
            </Section>
          )}
          {page === "Audit history" && (
            <Section title="Administrative & financial history">
              <SearchField value={query} onChange={setQuery} label="Search audit history" />
              {s.audit
                .filter((a) =>
                  `${a.action} ${a.actor} ${a.reason}`.toLowerCase().includes(query.toLowerCase()),
                )
                .map((a) => (
                  <div className="admin-audit-row" key={a.id}>
                    <ShieldCheck size={16} />
                    <div>
                      <strong>{a.action}</strong>
                      <small>
                        {a.actor} · {a.time}
                      </small>
                    </div>
                    <p>{a.reason}</p>
                  </div>
                ))}
              {!s.audit.some((a) =>
                `${a.action} ${a.actor} ${a.reason}`.toLowerCase().includes(query.toLowerCase()),
              ) && <div className="fin-empty">No audit events match your search.</div>}
              <p className="fin-caption mt-4">
                In-memory demonstration; not an immutable production audit log. Resets on page
                refresh.
              </p>
            </Section>
          )}
          <footer className="fin-footer">
            <ShieldCheck size={15} />
            All actions simulated. Funds, providers and account access remain unchanged.
            <Button variant="link" size="sm" asChild>
              <Link to="/billing">
                Customer billing
                <ArrowRight />
              </Link>
            </Button>
          </footer>
        </div>
      </main>
      {person && (
        <Modal
          title={person.business}
          description={`${person.id} · Registered ${person.registered}`}
          onClose={() => setPerson(null)}
        >
          <dl className="fin-dl">
            <dt>Customer</dt>
            <dd>{person.name}</dd>
            <dt>Email</dt>
            <dd>{person.email}</dd>
            <dt>Plan</dt>
            <dd>{person.id === "CUS-1001" ? s.plan : person.plan} · monthly</dd>
            <dt>Account</dt>
            <dd>
              <Status>{people.find((p) => p.id === person.id)?.status ?? person.status}</Status>
            </dd>
            <dt>Renewal</dt>
            <dd>1 Jan 2027</dd>
            <dt>Entitlements</dt>
            <dd>
              {s.rules.allowances[(person.id === "CUS-1001" ? s.plan : person.plan) as Plan]}{" "}
              monthly AI credits
            </dd>
            <dt>Meta connection</dt>
            <dd>{person.meta}</dd>
          </dl>
          <Button
            variant="outline"
            disabled={!canAct(role, "access")}
            onClick={() => {
              const status = people.find((p) => p.id === person.id)?.status;
              confirm({
                title: status === "Suspended" ? "Restore sample account" : "Suspend sample account",
                detail:
                  "This changes the administrative sample record only. It does not gate the customer workspace or alter funds.",
                permission: "access",
                run: (r) => {
                  const e = audit(
                    `${status === "Suspended" ? "Restored" : "Suspended"} ${person.id}`,
                    "access",
                    r,
                  );
                  if (!e)
                    setPeople((ps) =>
                      ps.map((p) =>
                        p.id === person.id
                          ? { ...p, status: status === "Suspended" ? "Active" : "Suspended" }
                          : p,
                      ),
                    );
                  return e;
                },
              });
              setPerson(null);
            }}
          >
            <LockKeyhole />
            Change account access
          </Button>
        </Modal>
      )}
      {payment && (
        <PaymentDetail
          payment={s.payments.find((p) => p.id === payment.id) ?? payment}
          company={s.company}
          onClose={() => setPayment(null)}
        >
          {payment.status === "Pending" && (
            <div className="fin-actions">
              {[true, false].map((approve) => (
                <Button
                  key={String(approve)}
                  variant={approve ? "default" : "outline"}
                  disabled={!canAct(role, "funds")}
                  onClick={() => {
                    confirm({
                      title: `${approve ? "Approve" : "Reject"} ${payment.kind.toLowerCase()}`,
                      detail: `${currency(payment.amount)} · ${payment.id}. Requires paused and settled advertising. Simulation only; no money will be transferred.`,
                      permission: "funds",
                      run: (r) => financeActions.review(payment.id, approve, role, r),
                    });
                    setPayment(null);
                  }}
                >
                  {approve ? "Approve request" : "Reject request"}
                </Button>
              ))}
            </div>
          )}
        </PaymentDetail>
      )}
      {action && (
        <Modal
          title={action.title}
          description="Controlled prototype action · audit reason required."
          onClose={() => {
            if (!busy) setAction(null);
          }}
        >
          <p>{action.detail}</p>
          <p className="fin-caption">
            Required permission: {action.permission} · acting as {role}
          </p>
          <Field label="Reason for this action" value={reason} onChange={setReason} />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button
            disabled={busy || !canAct(role, action.permission)}
            onClick={() => void execute()}
          >
            {busy ? <RefreshCw className="animate-spin" /> : <ShieldCheck />}
            {busy ? "Applying simulation…" : "Confirm sample action"}
          </Button>
        </Modal>
      )}
    </div>
  );
}
