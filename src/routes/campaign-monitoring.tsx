import { userFacingErrorMessage } from "@/lib/user-facing-errors";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { ShellPage } from "@/components/app/app-shell";
import { PageHeader } from "@/components/app/kit";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import {
  approveCampaignMonitoringAction,
  listCampaignMonitoringHistory,
  rejectCampaignMonitoringAction,
} from "@/lib/campaign-monitoring.functions";

export const Route = createFileRoute("/campaign-monitoring")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
  },
  head: () => ({ meta: [{ title: "Campaign learning — Kaliza" }, { name: "description", content: "Review campaign evidence, observations, learning and owner approvals." }] }),
  component: () => <ShellPage title="Campaign learning"><CampaignMonitoringPage /></ShellPage>,
});

type MonitoringRun = {
  id: string;
  campaign_id: string;
  business_id: string;
  business_name: string;
  status: string;
  scheduled_at: string;
  completed_at: string | null;
  decision: string | null;
  action_taken: string | null;
  approval_status: string;
  proposed_action: Record<string, unknown>;
  analysis: Record<string, unknown>;
  metrics_snapshot: Record<string, unknown>;
  execution_error: string | null;
  campaigns: { name?: string; status?: string } | null;
};

function dateLabel(value: string | null) {
  if (!value) return "Not completed";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
function numberLabel(value: unknown) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? new Intl.NumberFormat().format(amount) : "—";
}
function moneyLabel(value: unknown, currency: unknown, precision: unknown) {
  const amount = Number(value ?? 0) / Math.pow(10, Math.max(0, Math.min(6, Number(precision ?? 0))));
  if (!Number.isFinite(amount)) return "—";
  const code = typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : "";
  try { return code ? new Intl.NumberFormat(undefined, { style: "currency", currency: code, maximumFractionDigits: 2 }).format(amount) : new Intl.NumberFormat().format(amount); }
  catch { return new Intl.NumberFormat().format(amount); }
}

function CampaignMonitoringPage() {
  const [runs, setRuns] = useState<MonitoringRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again to view campaign reports.");
      const result = await listCampaignMonitoringHistory({ data: { accessToken: data.session.access_token } });
      setRuns(result as MonitoringRun[]);
    } catch (cause) {
      setError(userFacingErrorMessage(cause, "Campaign reports could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(run: MonitoringRun, decision: "approve" | "reject") {
    setBusyId(run.id);
    setError(null);
    setNotice(null);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again to review this recommendation.");
      const input = { data: { accessToken: data.session.access_token, runId: run.id } };
      if (decision === "approve") {
        const result = await approveCampaignMonitoringAction(input);
        setNotice(result.actionTaken === "paused" ? "Meta confirmed the campaign pause. The unused reservation was released." : "Your approval was recorded.");
      } else {
        await rejectCampaignMonitoringAction(input);
        setNotice("Recommendation declined. No campaign action was executed.");
      }
      await load();
    } catch (cause) {
      setError(userFacingErrorMessage(cause, "Your decision could not be processed."));
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="account-page campaign-intelligence-page">
      <PageHeader
        title="Campaign intelligence"
        description="See what happened when a business decision was tested, what the evidence shows, and what may be worth doing next."
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button>}
      />
      {notice && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</div>}
      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
      {loading ? (
        <div className="rounded-2xl border border-border p-8 text-center text-sm text-muted-foreground">Loading campaign reports…</div>
      ) : runs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground" />
          <h2 className="mt-3 font-semibold">No monitoring reports yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">When a campaign is running and Meta performance data is available, Kaliza will publish its observations and recommendations here.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {runs.map((run) => {
            const analysis = run.analysis ?? {};
            const metrics = run.metrics_snapshot ?? {};
            const recent = metrics["recent"] as Record<string, unknown> | undefined;
            const campaignName = run.campaigns?.name ?? "Campaign";
            const isPause = run.decision === "pause" || String(run.proposed_action?.["type"] ?? run.proposed_action?.["action"] ?? "") === "pause";
            const pending = run.approval_status === "pending" && run.status === "approval_required";
            const canExecute = isPause;
            const observations = Array.isArray(analysis["observations"]) ? analysis["observations"].filter((item): item is string => typeof item === "string") : [];
            return (
              <article key={run.id} className="overflow-hidden rounded-2xl border border-border bg-card">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 p-5">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{run.business_name}</p>
                    <h2 className="mt-1 text-base font-semibold">{campaignName}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">Report · {dateLabel(run.completed_at ?? run.scheduled_at)}</p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium capitalize">
                    {run.status === "needs_attention" ? <AlertTriangle className="h-3.5 w-3.5" /> : pending ? <Clock3 className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    {run.status.replaceAll("_", " ")}
                  </span>
                </div>
                <div className="space-y-5 p-5">
                  <div>
                    <p className="text-sm leading-6">{String(analysis["summary"] ?? "Monitoring run recorded without a summary.")}</p>
                    {typeof analysis["reason"] === "string" && analysis["reason"] && <p className="mt-2 text-sm text-muted-foreground">{analysis["reason"]}</p>}
                  </div>
                  {observations.length > 0 && <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What Kaliza observed</h3>
                    <ul className="mt-2 space-y-2">{observations.map((item, index) => <li key={index} className="flex gap-2 text-sm"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />{item}</li>)}</ul>
                  </div>}
                  {recent && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Metric label="Impressions" value={numberLabel(recent["impressions"])} />
                    <Metric label="Reach" value={numberLabel(recent["reach"])} />
                    <Metric label="Clicks" value={numberLabel(recent["clicks"])} />
                    <Metric label="Ad spend" value={moneyLabel(recent["spendMinor"], metrics["currency"], metrics["currencyPrecision"])} />
                  </div>}
                  {typeof analysis["recommendedNextStep"] === "string" && analysis["recommendedNextStep"] && <div className="rounded-xl bg-muted/60 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recommended next step</p>
                    <p className="mt-1 text-sm">{analysis["recommendedNextStep"]}</p>
                  </div>}
                  {pending && <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                    <div className="flex items-start gap-2">
                      <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div><p className="text-sm font-semibold">Your approval is required</p><p className="mt-1 text-sm text-muted-foreground">{canExecute ? "Approve to pause this campaign in Meta and release its unused advertising reservation, or decline to leave the campaign unchanged." : "This recommendation is a strategy change that needs your review. It is not yet an executable action in the current Meta integration, so approval will not be offered as a misleading one-click operation."}</p></div>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {canExecute && <Button onClick={() => void review(run, "approve")} disabled={busyId !== null}><CheckCircle2 className="mr-2 h-4 w-4" />{busyId === run.id ? "Processing…" : "Approve pause"}</Button>}
                      <Button variant="outline" onClick={() => void review(run, "reject")} disabled={busyId !== null}><XCircle className="mr-2 h-4 w-4" />Decline</Button>
                    </div>
                  </div>}
                  {run.action_taken && <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">Action completed: {run.action_taken.replaceAll("_", " ")}</p>}
                  {run.execution_error && <p className="rounded-lg bg-destructive/5 p-3 text-sm text-destructive">Needs reconciliation: {userFacingErrorMessage(run.execution_error, "The approved action needs reconciliation. Please contact support if this continues.")}</p>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>;
}
