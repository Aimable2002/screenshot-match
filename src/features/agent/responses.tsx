import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useFinance } from "@/features/finance/store";
import { balances } from "@/features/finance/model";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  CircleAlert,
  FlaskConical,
  Pause,
  Play,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { Button } from "@/components/ui/button";
import { creativeUrl } from "./brand";
import {
  approvePrototypeCampaign,
  draftSteps,
  money,
  mockAgentService,
  nextDraftStep,
} from "./service";
import type { Campaign, CampaignDraft, Message } from "./models";
export function CampaignResponse({
  campaigns,
  onPause,
  onAsk,
}: {
  campaigns: Campaign[];
  onPause: (id: string) => void;
  onAsk: (text: string) => void;
}) {
  return (
    <div className="response">
      <div className="response-heading">
        <h3>Your campaigns</h3>
        <span className="response-meta">Sample Meta data · 3 campaigns</span>
      </div>
      {campaigns.map((c) => (
        <div className="response-card" key={c.id}>
          <div className="campaign-row">
            <img
              className="campaign-thumb"
              src={creativeUrl}
              alt="Coffee and flowers campaign creative"
            />
            <div className="campaign-main">
              <h3>{c.name}</h3>
              <p>{c.objective} · Meta Ads</p>
            </div>
            <span className={`status ${c.status.toLowerCase()}`}>{c.status}</span>
            <Button
              variant="ghost"
              size="icon"
              title={c.status === "Active" ? `Pause ${c.name}` : `Resume ${c.name}`}
              aria-label={c.status === "Active" ? `Pause ${c.name}` : `Resume ${c.name}`}
              onClick={() => onPause(c.id)}
            >
              {c.status === "Active" ? <Pause /> : <Play />}
            </Button>
          </div>
          <div className="metrics-row">
            <Metric label="Total budget" value={money(c.budget)} />
            <Metric label="Spent" value={money(c.spent)} />
            <Metric label="Link clicks" value={c.clicks.toLocaleString()} />
          </div>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <span className="response-meta flex items-center gap-1">
          <CheckCircle2 size={12} />
          Demo synchronization · not connected to Meta
        </span>
        <Button variant="link" size="sm" onClick={() => onAsk("Create a new advertisement")}>
          Create a campaign <ArrowUpRight />
        </Button>
      </div>
    </div>
  );
}
function Metric({ label, value, change }: { label: string; value: string; change?: string }) {
  return (
    <div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {change && <div className="metric-change">{change}</div>}
    </div>
  );
}
export function PerformanceResponse() {
  const [metric, setMetric] = useState<"clicks" | "spend">("clicks");
  const [period, setPeriod] = useState("7");
  const all = mockAgentService.getCampaigns();
  const totals = all.reduce(
    (a, c) => ({
      spent: a.spent + c.spent,
      clicks: a.clicks + c.clicks,
      impressions: a.impressions + c.impressions,
      reach: a.reach + c.reach,
    }),
    { spent: 0, clicks: 0, impressions: 0, reach: 0 },
  );
  const factor = period === "30" ? 3.5 : 1;
  const series = mockAgentService.getTrends().map((point) => ({
    ...point,
    clicks: Math.round(point.clicks * factor),
    spend: Math.round(point.spend * factor),
  }));
  return (
    <div className="response response-card">
      <div className="response-heading">
        <h3>Performance at a glance</h3>
        <select
          className="compact"
          aria-label="Report date range"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        >
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>
      </div>
      <p className="response-meta">
        Sample report · {period === "7" ? "2–8 Dec 2026" : "9 Nov–8 Dec 2026"}
      </p>
      <div className="metric-grid">
        <Metric label="Amount spent" value={money(totals.spent * factor)} />
        <Metric
          label="Impressions"
          value={Math.round(totals.impressions * factor).toLocaleString()}
        />
        <Metric label="Reach" value={Math.round(totals.reach * factor).toLocaleString()} />
        <Metric label="Link clicks" value={Math.round(totals.clicks * factor).toLocaleString()} />
        <Metric
          label="Click-through rate"
          value={`${((totals.clicks / totals.impressions) * 100).toFixed(2)}%`}
        />
        <Metric label="Cost per click" value={`R${(totals.spent / totals.clicks).toFixed(2)}`} />
      </div>
      <div className="chart-section">
        <div className="chart-heading">
          <strong>{metric === "clicks" ? "Link click trend" : "Advertising spend trend"}</strong>
          <select
            className="compact"
            aria-label="Chart metric"
            value={metric}
            onChange={(e) => setMetric(e.target.value === "spend" ? "spend" : "clicks")}
          >
            <option value="clicks">Link clicks</option>
            <option value="spend">Spend</option>
          </select>
        </div>
        <div className="performance-chart">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 8, right: 10, left: -25, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="day"
                tick={{ fill: "var(--muted-foreground)", fontSize: 9 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted-foreground)", fontSize: 9 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                  borderRadius: 6,
                  fontSize: 11,
                }}
              />
              <Line
                type="monotone"
                dataKey={metric}
                stroke="var(--primary)"
                strokeWidth={2}
                dot={{ r: 3, fill: "var(--card)", strokeWidth: 2 }}
                activeDot={{ r: 5 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <table className="comparison">
        <thead>
          <tr>
            <th>Campaign</th>
            <th>Spent</th>
            <th>Clicks</th>
            <th>CTR</th>
          </tr>
        </thead>
        <tbody>
          {all.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td>
              <td>{money(c.spent * factor)}</td>
              <td>{Math.round(c.clicks * factor).toLocaleString()}</td>
              <td>{((c.clicks / c.impressions) * 100).toFixed(2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="response-meta mt-3">Reach is summed across campaigns; audiences may overlap.</p>
    </div>
  );
}
export function OpportunitiesResponse({ onExperiment }: { onExperiment: (id: string) => void }) {
  return (
    <div className="response">
      {mockAgentService.getOpportunities().map((o, i) => (
        <div className="response-card" key={o.id}>
          <div className="opportunity-title">
            <h3>{o.title}</h3>
            <span className={`status ${i === 1 ? "" : "draft"}`}>{o.type}</span>
          </div>
          <p className="opportunity-description">{o.description}</p>
          <div className="evidence">{o.evidence}</div>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="response-meta flex items-center gap-1">
              <TrendingUp size={12} />
              {o.confidence}
            </span>
            <Button size="sm" variant="outline" onClick={() => onExperiment(o.id)}>
              <FlaskConical />
              {o.action}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
export function ExperimentResponse({ id, onAsk }: { id?: string; onAsk: (text: string) => void }) {
  const opportunity =
    mockAgentService.getOpportunities().find((o) => o.id === id) ??
    mockAgentService.getOpportunities()[0];
  return (
    <div className="response response-card">
      <div className="response-heading">
        <h3>A small experiment. A useful answer.</h3>
        <FlaskConical size={17} className="text-primary" />
      </div>
      <p className="opportunity-description">{opportunity?.title}</p>
      <dl className="review-list">
        <dt>Hypothesis</dt>
        <dd>{opportunity?.description}</dd>
        <dt>Test</dt>
        <dd>
          Show a focused offer to a local audience, with a separate comparison group receiving your
          usual message.
        </dd>
        <dt>Duration</dt>
        <dd>14 days</dd>
        <dt>Sample budget</dt>
        <dd>R1,500 total · split evenly between variants</dd>
        <dt>Success signal</dt>
        <dd>
          At least 15% more attributed store visits than the comparison group, at a similar cost per
          visit.
        </dd>
        <dt>Learning</dt>
        <dd>
          Compare results after 14 days. If the sample is too small, extend the test rather than
          declaring a winner.
        </dd>
      </dl>
      <div className="notice">
        <CircleAlert size={13} />
        This is a proposed experiment, not a verified outcome. Any spend would require your
        approval.
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={() => onAsk("Create an advertisement for this experiment")}
      >
        Build a campaign proposal <ArrowUpRight />
      </Button>
    </div>
  );
}
export function WalletResponse({ onAsk }: { onAsk: (text: string) => void }) {
  const finance = useFinance();
  const w = balances(finance);
  return (
    <div className="response response-card">
      <div className="response-heading">
        <h3>Your growth wallet</h3>
        <span className="status">Sample balance</span>
      </div>
      <div className="wallet-total">
        {money(w.balance)}
        <div className="metric-label mt-2">Total wallet balance</div>
      </div>
      <div className="wallet-breakdown">
        <Metric label="Available allocation" value={money(w.available)} />
        <Metric label="Reserved funds" value={money(w.reserved)} />
        <Metric label="Advertising spend" value={money(w.spend)} />
        <Metric label="Management fees" value={money(w.fees)} />
        <Metric label="Pending returns" value={money(w.pending)} />
      </div>
      <div className="notice">
        <CircleAlert size={13} />
        Demo wallet only. No real funds, payments, or advertising accounts are connected.
      </div>
      <div className="response-heading">
        <h3>Transaction history</h3>
        <span className="response-meta">Sample ledger</span>
      </div>
      {finance.payments.map((t) => (
        <div className="transaction" key={t.id}>
          <div>
            {t.kind}
            <small>
              {t.date} · {t.status}
            </small>
          </div>
          <strong>{money(Math.abs(t.amount))}</strong>
        </div>
      ))}
      <Button variant="outline" className="mt-4" asChild>
        <Link to="/billing">
          Manage billing & payments <ArrowUpRight />
        </Link>
      </Button>
      <Button
        variant="link"
        size="sm"
        className="mt-3"
        onClick={() => onAsk("Plan an advertising budget")}
      >
        Plan my next allocation <ArrowUpRight />
      </Button>
    </div>
  );
}
export function CreateResponse({
  draft,
  active,
  approved,
  onAnswer,
  onApprove,
  onEdit,
}: {
  draft: CampaignDraft;
  active: boolean;
  approved: boolean;
  onAnswer: (answer: string) => void;
  onApprove: () => void;
  onEdit: () => void;
}) {
  const step = nextDraftStep(draft);
  const completed = draftSteps.filter((s) => draft[s.key]).length;
  if (!active)
    return (
      <div className="response-meta mt-3">Campaign planning step saved in this conversation.</div>
    );
  if (step)
    return (
      <div className="response">
        <div className="response-meta">
          Campaign proposal · {completed + 1} of {draftSteps.length}
        </div>
        <div className="workflow-progress">
          {draftSteps.map((s, i) => (
            <span key={s.key} className={i <= completed ? "complete" : ""} />
          ))}
        </div>
        <div className="choice-row">
          {step.options.map((option) => (
            <Button
              key={option}
              variant="outline"
              size="sm"
              className="h-auto min-h-8 whitespace-normal text-left py-2"
              onClick={() => onAnswer(option)}
            >
              {option}
            </Button>
          ))}
        </div>
      </div>
    );
  const result = approvePrototypeCampaign(draft);
  return (
    <div className="response response-card">
      <div className="response-heading">
        <h3>Your campaign proposal</h3>
        <span className={`status ${approved ? "" : "draft"}`}>
          {approved ? "Approved · demo" : "Ready for review"}
        </span>
      </div>
      <div className="creative-preview">
        <img src={creativeUrl} alt="Coffee and flower advertisement concept" />
        <div className="creative-overlay">
          <h3>{draft.headline}</h3>
          <p>
            {draft.creative.includes("video")
              ? "Short video concept · 10 seconds · coffee pour → fresh bouquet → store invitation"
              : "Bloom & Brew · Coffee & flowers"}
          </p>
        </div>
      </div>
      <p className="opportunity-description">{draft.copy}</p>
      <dl className="review-list">
        {draftSteps
          .filter((s) => s.key !== "copy" && s.key !== "headline")
          .map((s) => (
            <div className="contents" key={s.key}>
              <dt>{s.key.charAt(0).toUpperCase() + s.key.slice(1)}</dt>
              <dd>{draft[s.key]}</dd>
            </div>
          ))}
      </dl>
      <div className="notice">
        <CircleAlert size={13} />
        {approved
          ? result.message
          : "Review every detail before approving. This prototype will not launch an advertisement or charge your wallet."}
      </div>
      {!approved && (
        <div className="flex gap-2">
          <Button size="sm" onClick={onApprove}>
            <Check />
            Approve proposal
          </Button>
          <Button size="sm" variant="outline" onClick={onEdit}>
            <RefreshCw />
            Revise proposal
          </Button>
        </div>
      )}
    </div>
  );
}
export function ContextualResponse({
  message,
  campaigns,
  draft,
  createMessageId,
  approved,
  onPause,
  onAsk,
  onExperiment,
  onAnswer,
  onApprove,
  onEdit,
}: {
  message: Message;
  campaigns: Campaign[];
  draft: CampaignDraft;
  createMessageId: string | null;
  approved: boolean;
  onPause: (id: string) => void;
  onAsk: (text: string) => void;
  onExperiment: (id: string) => void;
  onAnswer: (answer: string) => void;
  onApprove: () => void;
  onEdit: () => void;
}) {
  switch (message.kind) {
    case "campaigns":
      return <CampaignResponse campaigns={campaigns} onPause={onPause} onAsk={onAsk} />;
    case "performance":
      return <PerformanceResponse />;
    case "opportunities":
      return <OpportunitiesResponse onExperiment={onExperiment} />;
    case "experiment":
      return (
        <ExperimentResponse {...(message.detail ? { id: message.detail } : {})} onAsk={onAsk} />
      );
    case "wallet":
      return <WalletResponse onAsk={onAsk} />;
    case "create":
      return (
        <CreateResponse
          draft={draft}
          active={message.id === createMessageId}
          approved={approved}
          onAnswer={onAnswer}
          onApprove={onApprove}
          onEdit={onEdit}
        />
      );
    default:
      return null;
  }
}
