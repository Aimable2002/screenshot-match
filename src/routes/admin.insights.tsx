import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowUpRight, BarChart3, Building2, CheckCircle2, Coins, Receipt, Search, Target, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ShellPage } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/lib/supabase";
import { getAdminPortfolio } from "@/lib/admin-portfolio.functions";

export const Route = createFileRoute("/admin/insights")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
  },
  head: () => ({ meta: [{ title: "Admin intelligence — Kaliza" }, { name: "description", content: "Portfolio performance, business value and AI operations." }] }),
  component: AdminInsightsPage,
});

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}
function percent(value: number | null) {
  return value === null ? "Not enough data" : `${(value * 100).toFixed(1)}%`;
}
function moneyGroups(rows: Array<{ currency: string; precision: number; amountMinor: number }>) {
  if (!rows.length) return "No records";
  return rows.map((row) => `${row.currency} ${new Intl.NumberFormat(undefined, { maximumFractionDigits: row.precision }).format(row.amountMinor / Math.pow(10, row.precision))}`).join(" · ");
}
function CreditRunway({ status, estimate }: { status: string; estimate: number | null }) {
  if (status === "unknown") return <span className="text-xs text-muted-foreground">Not enough history</span>;
  return <span className={status === "at_risk" ? "text-xs font-semibold text-destructive" : "text-xs font-medium text-emerald-700"}>{status === "at_risk" ? "At risk" : "Sufficient"} · {estimate === null ? "—" : compact(estimate)} estimated credits</span>;
}
function compact(value: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}
function durationLabel(minutes: number | null) {
  if (minutes === null) return "Unavailable";
  if (minutes < 60) return `${minutes.toFixed(1)} min`;
  return `${(minutes / 60).toFixed(1)} hr`;
}
function MetricCard({ label, value, detail, icon: Icon }: { label: string; value: string; detail: string; icon: typeof Activity }) {
  return <article className="portfolio-metric"><div className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">{label}</span><Icon className="h-4 w-4 text-primary" /></div><p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></article>;
}
function Trend({ value, metric }: { value: string; metric?: string }) {
  if (value === "improving") return <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><TrendingUp className="h-3.5 w-3.5" /> Improving{metric ? ` · ${metric}` : ""}</span>;
  if (value === "declining") return <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive"><TrendingDown className="h-3.5 w-3.5" /> Declining{metric ? ` · ${metric}` : ""}</span>;
  if (value === "stable") return <span className="text-xs font-medium text-muted-foreground">Stable{metric ? ` · ${metric}` : ""}</span>;
  if (value === "mixed") return <span className="text-xs font-medium text-amber-700">Mixed trend</span>;
  return <span className="text-xs text-muted-foreground">Insufficient data</span>;
}

function AdminInsightsPage() {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const portfolio = useQuery({
    queryKey: ["admin-portfolio-analytics"],
    queryFn: async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again.");
      return getAdminPortfolio({ data: { accessToken: data.session.access_token } });
    },
    refetchInterval: 120000,
  });
  const data = portfolio.data;
  const businesses = data?.businesses ?? [];
  const filtered = useMemo(() => businesses.filter((business) => `${business.name} ${business.businessType ?? ""} ${business.location ?? ""}`.toLowerCase().includes(search.toLowerCase())), [businesses, search]);
  const selected = businesses.find((business) => business.id === selectedId) ?? null;
  const chartData = businesses.filter((business) => business.campaigns.performanceDays > 0).sort((a, b) => b.campaigns.current.clicks - a.campaigns.current.clicks).slice(0, 8).map((business) => ({ name: business.name.length > 18 ? business.name.slice(0, 18) + "…" : business.name, clicks: business.campaigns.current.clicks, results: business.campaigns.current.results }));
  const summary = data?.summary;

  return <ShellPage title="Admin intelligence">
    <div className="portfolio-page">
      <header className="portfolio-heading">
        <div>
          <p className="portfolio-eyebrow">Management view · Last 60 days</p>
          <h1>Is Kaliza delivering value?</h1>
          <p>See business activity, campaign movement, task completion and AI operating costs from recorded platform data.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link to="/admin/settings">Platform settings <ArrowUpRight className="ml-2 h-4 w-4" /></Link></Button>
          <Button variant="outline" onClick={() => void portfolio.refetch()} disabled={portfolio.isFetching}>Refresh data</Button>
        </div>
      </header>

      {portfolio.isLoading ? <div className="portfolio-state">Loading live portfolio data…</div> : portfolio.isError ? <div role="alert" className="portfolio-error">Portfolio analytics could not be loaded. Check administrator access and database availability.</div> : <>
        <section className="portfolio-metrics-grid">
          <MetricCard label="Businesses" value={String(summary?.businesses ?? 0)} detail={`${summary?.payingBusinesses ?? 0} with active paid subscriptions`} icon={Building2} />
          <MetricCard label="Active campaigns" value={String(summary?.activeCampaigns ?? 0)} detail={`${summary?.campaignsWithPerformanceData ?? 0} campaigns with recorded metrics`} icon={Target} />
          <MetricCard label="Task completion" value={percent(summary?.taskCompletionRate ?? null)} detail={`${summary?.taskCompleted ?? 0} completed · ${summary?.taskFailed ?? 0} failed · ${summary?.taskPaused ?? 0} paused`} icon={CheckCircle2} />
          <MetricCard label="AI provider cost" value={(summary?.providerCostRecords ?? 0) > 0 ? money(summary?.providerCostUsd ?? 0) : "No records"} detail={(summary?.providerCostRecords ?? 0) > 0 ? `${summary?.providerCostRecords} provider cost records · ${compact(summary?.creditsCharged ?? 0)} credits charged` : "No provider cost telemetry in this window"} icon={Coins} />
          <MetricCard label="Average task completion" value={durationLabel(summary?.averageCompletionMinutes ?? null)} detail="Completed agent tasks only" icon={Activity} />
          <MetricCard label="Provider cost / completed task" value={summary?.averageProviderCostPerCompletedTaskUsd == null ? "Unavailable" : money(summary.averageProviderCostPerCompletedTaskUsd)} detail="Based on task-level provider cost records" icon={Coins} />
          <MetricCard label="Task failure rate" value={percent(summary?.taskFailureRate ?? null)} detail="Failed tasks divided by completed + failed tasks" icon={AlertTriangle} />
          <MetricCard label="Accounts low on runway" value={String(summary?.accountsAtCreditRisk ?? 0)} detail="Shared balance below estimated cost of outstanding tasks" icon={AlertTriangle} />
          <MetricCard label="Service revenue" value={moneyGroups(data?.finance.serviceRevenue ?? [])} detail="Subscriptions and AI top-ups; grouped by currency" icon={Receipt} />
          <MetricCard label="Ad management fees" value={moneyGroups(data?.finance.adManagementFees ?? [])} detail="Kaliza fee only; advertising principal excluded" icon={Wallet} />
        </section>

        <section className="portfolio-insight-grid">
          <article className="portfolio-panel">
            <div className="portfolio-panel-heading"><div><h2>Campaign activity by business</h2><p>Recorded clicks over the last 30 days; a consistent cross-campaign metric.</p></div><BarChart3 className="h-5 w-5 text-primary" /></div>
            {chartData.length ? <div className="h-72 w-full pt-4"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 32 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="name" angle={-22} textAnchor="end" interval={0} tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="clicks" name="Clicks" fill="var(--primary)" radius={[5,5,0,0]} /> </BarChart></ResponsiveContainer></div> : <div className="portfolio-empty"><BarChart3 className="h-6 w-6" /><p>No campaign performance history has been recorded yet.</p></div>}
          </article>
          <article className="portfolio-panel">
            <div className="portfolio-panel-heading"><div><h2>Portfolio signals</h2><p>Business-level campaign trend classification.</p></div><Activity className="h-5 w-5 text-primary" /></div>
            <div className="portfolio-signal"><span className="signal-dot signal-good" /><div><strong>{summary?.improvingBusinesses ?? 0}</strong><span>Businesses improving</span></div></div>
            <div className="portfolio-signal"><span className="signal-dot signal-risk" /><div><strong>{summary?.decliningBusinesses ?? 0}</strong><span>Businesses declining</span></div></div>
            <div className="portfolio-signal"><span className="signal-dot signal-neutral" /><div><strong>{summary?.stableBusinesses ?? 0}</strong><span>Businesses stable</span></div></div>
            <div className="portfolio-signal"><span className="signal-dot signal-neutral" /><div><strong>{summary?.mixedBusinesses ?? 0}</strong><span>Mixed campaign trends</span></div></div>
            <div className="portfolio-signal"><span className="signal-dot signal-neutral" /><div><strong>{summary?.insufficientCampaignData ?? 0}</strong><span>Insufficient campaign data</span></div></div>
            <p className="portfolio-footnote">Trend labels compare recent clicks and results with the preceding period. Missing history is not classified as failure.</p>
          </article>
        </section>

        <section className="portfolio-panel">
          <div className="portfolio-panel-heading portfolio-business-heading">
            <div><h2>Business performance</h2><p>Open a business report to inspect credits, completed work, campaigns and creative production.</p></div>
            <div className="relative w-full sm:max-w-xs"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search businesses…" className="pl-9" /></div>
          </div>
          <div className="portfolio-table-wrap"><table className="portfolio-table"><thead><tr><th>Business</th><th>Plan</th><th>AI credits</th><th>Tasks completed</th><th>Credit runway</th><th>Campaign trend</th><th>AI cost</th><th></th></tr></thead><tbody>
            {filtered.map((business) => <tr key={business.id} className={selectedId === business.id ? "selected" : ""}>
              <td><button className="portfolio-business-link" onClick={() => setSelectedId(business.id)}><strong>{business.name}</strong><span>{business.businessType || business.location || "Business profile"}</span></button></td>
              <td>{business.isPaying ? <span className="portfolio-tag paid">{business.planName ?? "Paid"}</span> : <span className="portfolio-tag">No active plan</span>}</td>
              <td>{business.credits === null ? "Unavailable" : compact(business.credits)}{business.creditDebt > 0 && <span className="block text-xs text-destructive">{compact(business.creditDebt)} debt</span>}</td>
              <td>{business.tasks.total ? `${business.tasks.completed}/${business.tasks.total}` : "No tasks"}</td>
              <td><CreditRunway status={business.creditSufficiency} estimate={business.tasks.projectedCreditsToFinish} /></td>
              <td><Trend value={business.campaigns.trend} metric={business.campaigns.trendMetric} /></td>
              <td>{money(business.ai.providerCostUsd)}</td>
              <td><Button size="sm" variant="ghost" onClick={() => setSelectedId(business.id)}>Report <ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Button></td>
            </tr>)}
          </tbody></table></div>
          {!filtered.length && <div className="portfolio-empty">No businesses match this search.</div>}
        </section>

        {selected && <section className="portfolio-report">
          <div className="portfolio-report-heading"><div><p className="portfolio-eyebrow">Business report</p><h2>{selected.name}</h2><p>{selected.businessType || "Business"}{selected.location ? ` · ${selected.location}` : ""}</p></div><Button variant="outline" size="sm" onClick={() => setSelectedId(null)}>Close report</Button></div>
          <div className="portfolio-report-grid">
            <div><span>Owner account AI credits</span><strong>{selected.credits === null ? "Unavailable" : compact(selected.credits)}</strong><small>{selected.creditDebt > 0 ? `${compact(selected.creditDebt)} credits in debt` : "Balance after active reservations"}</small></div>
            <div><span>Task completion rate</span><strong>{percent(selected.tasks.completionRate)}</strong><small>{selected.tasks.completed} complete · {selected.tasks.failed} failed · {selected.tasks.queued} queued · {selected.tasks.processing} processing · {selected.tasks.paused} paused · {selected.tasks.needsAttention} needs attention</small></div>
            <div><span>Campaigns</span><strong>{selected.campaigns.active} active / {selected.campaigns.total} total</strong><small>{selected.campaigns.paused} paused</small></div>
            <div><span>Provider AI cost</span><strong>{selected.ai.costRecords > 0 ? money(selected.ai.providerCostUsd) : "No records"}</strong><small>{selected.ai.events > 0 ? `${compact(selected.ai.creditsCharged)} credits charged · 60-day window` : "No usage or monitoring records in this window"}</small></div>
            <div><span>Estimated credits to finish work</span><strong>{selected.tasks.projectedCreditsToFinish === null ? "Unavailable" : compact(selected.tasks.projectedCreditsToFinish)}</strong><small>{selected.tasks.accountOutstandingTasks} queued, processing, paused or needs-attention tasks across the owner’s businesses · average from {selected.tasks.averageCompletedTaskSamples} completed tasks</small></div>
          </div>
          <div className="portfolio-report-sections">
            <article><h3>Campaign performance · last 30 days</h3><Trend value={selected.campaigns.trend} metric={selected.campaigns.trendMetric} />
              {selected.campaigns.daily.length ? <div className="mt-3 h-48 w-full"><ResponsiveContainer width="100%" height="100%"><LineChart data={selected.campaigns.daily} margin={{ top: 8, right: 8, left: -18, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={24} /><YAxis tick={{ fontSize: 10 }} /><Tooltip /><Line type="monotone" dataKey="clicks" name="Clicks" stroke="var(--primary)" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer></div> : <p className="portfolio-footnote">No daily campaign history has been recorded for this business.</p>}
              <dl><div><dt>Impressions</dt><dd>{selected.campaigns.performanceDays ? compact(selected.campaigns.current.impressions) : "Unavailable"}</dd></div><div><dt>Campaign reach (sum)</dt><dd>{selected.campaigns.performanceDays ? compact(selected.campaigns.current.reach) : "Unavailable"}</dd></div><div><dt>Clicks</dt><dd>{selected.campaigns.performanceDays ? compact(selected.campaigns.current.clicks) : "Unavailable"}</dd></div><div><dt>CTR</dt><dd>{selected.campaigns.current.ctrPercent === null ? "Unavailable" : selected.campaigns.current.ctrPercent.toFixed(2) + "%"}</dd></div><div><dt>Landing page views</dt><dd>{selected.campaigns.performanceDays ? compact(selected.campaigns.current.landingPageViews) : "Unavailable"}</dd></div><div><dt>CPC</dt><dd>{selected.campaigns.current.cpcMinor === null ? "Unavailable" : compact(selected.campaigns.current.cpcMinor) + " minor units"}</dd></div><div><dt>{selected.campaigns.resultType ? `Results · ${selected.campaigns.resultType}` : "Results"}</dt><dd>{selected.campaigns.resultTypesCount > 1 ? "Mixed types" : selected.campaigns.resultType ? compact(selected.campaigns.current.results) : "Unavailable"}</dd></div><div><dt>Spend</dt><dd>{selected.campaigns.spendCurrency === "MULTIPLE" ? "Multiple currencies" : selected.campaigns.spendCurrency && selected.campaigns.current.spendMinor !== null ? `${selected.campaigns.spendCurrency} ${compact(selected.campaigns.current.spendMinor)} minor units` : "Unavailable"}</dd></div></dl><p className="portfolio-footnote">Previous 30 days: {compact(selected.campaigns.previous.clicks)} clicks · {selected.campaigns.resultType ? compact(selected.campaigns.previous.results) + " " + selected.campaigns.resultType : selected.campaigns.resultTypesCount > 1 ? "Mixed result types; not summed" : "No comparable result type"}. Performance rows: {selected.campaigns.performanceDays} days.</p></article>
            <article><h3>Work delivered</h3><dl><div><dt>Completed tasks</dt><dd>{selected.tasks.completed}</dd></div><div><dt>Failed tasks</dt><dd>{selected.tasks.failed}</dd></div><div><dt>Paused tasks</dt><dd>{selected.tasks.paused}</dd></div><div><dt>Outstanding tasks</dt><dd>{selected.tasks.outstanding}</dd></div><div><dt>Queued</dt><dd>{selected.tasks.queued}</dd></div><div><dt>Processing</dt><dd>{selected.tasks.processing}</dd></div><div><dt>Needs attention</dt><dd>{selected.tasks.needsAttention}</dd></div><div><dt>Average completed task cost</dt><dd>{selected.tasks.averageCompletedTaskCredits === null ? "Unavailable" : compact(selected.tasks.averageCompletedTaskCredits) + " credits (" + selected.tasks.averageCompletedTaskSamples + " samples)"}</dd></div><div><dt>Average completion time</dt><dd>{durationLabel(selected.tasks.averageCompletionMinutes)}</dd></div><div><dt>Provider cost / completed task</dt><dd>{selected.tasks.averageProviderCostPerCompletedTaskUsd == null ? "Unavailable" : money(selected.tasks.averageProviderCostPerCompletedTaskUsd)}</dd></div><div><dt>Monitoring runs</dt><dd>{selected.monitoring.runs}</dd></div><div><dt>Monitoring pauses</dt><dd>{selected.monitoring.pauses}</dd></div><div><dt>Pending approvals</dt><dd>{selected.monitoring.pendingApprovals}</dd></div><div><dt>Approved / declined</dt><dd>{selected.monitoring.approved} / {selected.monitoring.rejected}</dd></div><div><dt>Creatives produced</dt><dd>{selected.creatives.total} ({selected.creatives.images} images · {selected.creatives.videos} videos)</dd></div><div><dt>Image revisions</dt><dd>{selected.creatives.imageRevisions}</dd></div></dl></article>
          </div>
          <p className="portfolio-footnote">AI credits belong to the owner account and are shared across that owner’s businesses. Estimated credits to finish outstanding tasks use the owner account’s average actual credits consumed by completed tasks in the reporting window, multiplied by all outstanding tasks across the owner’s businesses, then subtract current task reservations. It is a planning estimate, not a guaranteed task cost. If there is no completed-task usage history, the estimate is marked unavailable. Revenue is separated by currency; advertising principal is excluded and only the configured management fee is counted. Provider costs are recorded in USD, so the dashboard does not calculate a cross-currency margin without a verified FX rate.</p>
        </section>}
        <p className="portfolio-updated">Data refreshed {new Date(data?.generatedAt ?? Date.now()).toLocaleString()} · Source window: 60 days</p>
      </>}
    </div>
  </ShellPage>;
}
