import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Edit3, Package, Save, ShieldCheck, X } from "lucide-react";
import { ShellPage } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/supabase";
import { createAiCreditPackage, setBillingItemActive, updateAiCreditPackage, updateSubscriptionPlan } from "@/lib/admin-billing.functions";

type Plan = {
  id: string; code: string; name: string; description: string | null; price_minor: number; currency: string; currency_precision: number;
  billing_period: "monthly" | "yearly"; included_credits: number; entitlements: { shared_intelligence?: boolean } | null; active: boolean; pricing_version: number;
  image_commitment_min: number | null; image_commitment_max: number | null; video_commitment_min: number | null; video_commitment_max: number | null;
};
type CreditPackage = { id: string; code: string; name: string; description: string | null; price_minor: number; currency: string; currency_precision: number; credits: number; active: boolean; pricing_version: number };
type Editor = { kind: "plan" | "package"; id: string; version: number; name: string; description: string; price: string; currency: string; precision: string; credits: string; period: "monthly" | "yearly"; shared: boolean; imageMin: string; imageMax: string; videoMin: string; videoMax: string };

export const Route = createFileRoute("/admin/packages")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
  },
  head: () => ({ meta: [{ title: "Packages and pricing — Kaliza" }, { name: "description", content: "Manage service plans and AI top-up pricing." }] }),
  component: AdminPackagesPage,
});

function decimalPrice(minor: number, precision: number) { return (Number(minor) / Math.pow(10, precision)).toFixed(precision); }

function AdminPackagesPage() {
  const qc = useQueryClient();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [newPackage, setNewPackage] = useState({ code: "", name: "", description: "", price: "", credits: "100" });
  const catalogue = useQuery({
    queryKey: ["admin-billing-items"],
    queryFn: async () => {
      const [plans, packages] = await Promise.all([
        supabase.from("subscription_plans").select("id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,active,pricing_version,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max").order("sort_order"),
        supabase.from("ai_credit_packages").select("id,code,name,description,price_minor,currency,currency_precision,credits,active,pricing_version").order("sort_order"),
      ]);
      if (plans.error || packages.error) throw new Error("Billing catalogue could not be loaded.");
      return { plans: (plans.data ?? []) as Plan[], packages: (packages.data ?? []) as CreditPackage[] };
    },
  });
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ["admin-billing-items"] }); };
  const updatePlan = useMutation({
    mutationFn: async (form: Editor) => {
      const session = await supabase.auth.getSession();
      if (!session.data.session) throw new Error("Sign in again.");
      const price = Number(form.price), credits = Number(form.credits), precision = Number(form.precision);
      if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(credits) || credits < 0 || !Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error("Enter valid price, precision and included credits.");
      const commitment = (value: string) => value.trim() === "" ? null : Number(value);
      return updateSubscriptionPlan({ data: {
        accessToken: session.data.session.access_token, id: form.id, expectedVersion: form.version,
        name: form.name.trim(), description: form.description, priceMinor: Math.round(price * Math.pow(10, precision)),
        currency: form.currency.toUpperCase(), currencyPrecision: precision, billingPeriod: form.period,
        includedCredits: credits, sharedIntelligence: form.shared,
        imageCommitmentMin: commitment(form.imageMin), imageCommitmentMax: commitment(form.imageMax),
        videoCommitmentMin: commitment(form.videoMin), videoCommitmentMax: commitment(form.videoMax),
      }});
    },
    onSuccess: async () => { setEditor(null); setNotice("Service package updated. New checkouts use the new version; existing paid periods remain unchanged."); setErrorText(null); await refresh(); },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Plan update failed."),
  });
  const updatePackage = useMutation({
    mutationFn: async (form: Editor) => {
      const session = await supabase.auth.getSession();
      if (!session.data.session) throw new Error("Sign in again.");
      const price = Number(form.price), credits = Number(form.credits), precision = Number(form.precision);
      if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(credits) || credits <= 0 || !Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error("Enter valid price, precision and credits.");
      return updateAiCreditPackage({ data: {
        accessToken: session.data.session.access_token, id: form.id, expectedVersion: form.version,
        name: form.name.trim(), description: form.description, priceMinor: Math.round(price * Math.pow(10, precision)),
        currency: form.currency.toUpperCase(), currencyPrecision: precision, credits,
      }});
    },
    onSuccess: async () => { setEditor(null); setNotice("AI top-up package updated. Existing payment checkouts retain their saved amount and credit allocation."); setErrorText(null); await refresh(); },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Top-up package update failed."),
  });
  const toggleActive = useMutation({
    mutationFn: async (input: { id: string; kind: "plan" | "package"; active: boolean }) => {
      const session = await supabase.auth.getSession();
      if (!session.data.session) throw new Error("Sign in again.");
      return setBillingItemActive({ data: { accessToken: session.data.session.access_token, ...input } });
    },
    onSuccess: async () => { setNotice("Catalogue availability updated."); await refresh(); },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Availability update failed."),
  });
  const createPackage = useMutation({
    mutationFn: async () => {
      const session = await supabase.auth.getSession();
      if (!session.data.session) throw new Error("Sign in again.");
      const config = await supabase.from("platform_config").select("currency,currency_precision").eq("id", true).single();
      if (config.error) throw new Error("Platform currency configuration is unavailable.");
      const price = Number(newPackage.price), credits = Number(newPackage.credits);
      if (!newPackage.code.trim() || !newPackage.name.trim() || !Number.isFinite(price) || price <= 0 || !Number.isInteger(credits) || credits <= 0) throw new Error("Complete all top-up package fields.");
      return createAiCreditPackage({ data: { accessToken: session.data.session.access_token, code: newPackage.code.trim().toLowerCase(), name: newPackage.name.trim(), description: newPackage.description, priceMinor: Math.round(price * Math.pow(10, config.data.currency_precision)), currency: config.data.currency, currencyPrecision: config.data.currency_precision, credits } });
    },
    onSuccess: async () => { setNewPackage({ code: "", name: "", description: "", price: "", credits: "100" }); setNotice("AI top-up package created."); setErrorText(null); await refresh(); },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Package creation failed."),
  });

  function editPlan(plan: Plan) {
    setEditor({ kind: "plan", id: plan.id, version: plan.pricing_version ?? 1, name: plan.name, description: plan.description ?? "", price: decimalPrice(plan.price_minor, plan.currency_precision), currency: plan.currency, precision: String(plan.currency_precision), credits: String(plan.included_credits), period: plan.billing_period, shared: plan.entitlements?.shared_intelligence === true, imageMin: plan.image_commitment_min == null ? "" : String(plan.image_commitment_min), imageMax: plan.image_commitment_max == null ? "" : String(plan.image_commitment_max), videoMin: plan.video_commitment_min == null ? "" : String(plan.video_commitment_min), videoMax: plan.video_commitment_max == null ? "" : String(plan.video_commitment_max) });
  }
  function editCreditPackage(pack: CreditPackage) {
    setEditor({ kind: "package", id: pack.id, version: pack.pricing_version ?? 1, name: pack.name, description: pack.description ?? "", price: decimalPrice(pack.price_minor, pack.currency_precision), currency: pack.currency, precision: String(pack.currency_precision), credits: String(pack.credits), period: "monthly", shared: false, imageMin: "", imageMax: "", videoMin: "", videoMax: "" });
  }
  const currencySymbol = (currency: string) => currency;

  return <ShellPage title="Packages & pricing"><div className="account-page admin-packages-page">
    <header className="portfolio-heading"><div><p className="portfolio-eyebrow">Commercial catalogue</p><h1>Packages & pricing</h1><p>Change what new customers purchase. Pricing edits are versioned and recorded in the administrator audit log.</p></div><Button variant="outline" asChild><Link to="/admin/insights">Portfolio intelligence</Link></Button></header>
    {notice && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">{notice}</p>}
    {errorText && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{errorText}</p>}
    {catalogue.isLoading ? <div className="portfolio-state">Loading pricing catalogue…</div> : catalogue.isError ? <div role="alert" className="portfolio-error">Pricing catalogue could not be loaded.</div> : <>
      <section className="portfolio-panel"><div className="portfolio-panel-heading"><div><h2>Service subscription plans</h2><p>Monthly or yearly service packages and their included production commitments.</p></div><ShieldCheck className="h-5 w-5 text-primary" /></div>
        <div className="admin-price-list">{(catalogue.data?.plans ?? []).map((plan) => <article key={plan.id} className="admin-price-item"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong>{plan.name}</strong><span className={plan.active ? "portfolio-tag paid" : "portfolio-tag"}>{plan.active ? "Available" : "Inactive"}</span><span className="portfolio-tag">v{plan.pricing_version ?? 1}</span></div><p>{currencySymbol(plan.currency)} {decimalPrice(plan.price_minor, plan.currency_precision)} / {plan.billing_period} · {plan.included_credits.toLocaleString()} AI credits</p><small>{plan.image_commitment_min ?? "—"}–{plan.image_commitment_max ?? "—"} images · {plan.video_commitment_min ?? "—"}–{plan.video_commitment_max ?? "—"} videos</small></div><div className="flex shrink-0 flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => editPlan(plan)}><Edit3 className="mr-1.5 h-3.5 w-3.5" />Edit</Button><Button size="sm" variant="ghost" onClick={() => toggleActive.mutate({ id: plan.id, kind: "plan", active: !plan.active })}>{plan.active ? "Deactivate" : "Activate"}</Button></div></article>)}</div>
      </section>
      <section className="portfolio-panel"><div className="portfolio-panel-heading"><div><h2>AI credit top-ups</h2><p>One-time credit purchases. These do not change advertising funds or subscription terms.</p></div><Package className="h-5 w-5 text-primary" /></div>
        <div className="admin-price-list">{(catalogue.data?.packages ?? []).map((pack) => <article key={pack.id} className="admin-price-item"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong>{pack.name}</strong><span className={pack.active ? "portfolio-tag paid" : "portfolio-tag"}>{pack.active ? "Available" : "Inactive"}</span><span className="portfolio-tag">v{pack.pricing_version ?? 1}</span></div><p>{pack.currency} {decimalPrice(pack.price_minor, pack.currency_precision)} · {pack.credits.toLocaleString()} credits</p><small>{pack.description || "No description provided."}</small></div><div className="flex shrink-0 flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => editCreditPackage(pack)}><Edit3 className="mr-1.5 h-3.5 w-3.5" />Edit</Button><Button size="sm" variant="ghost" onClick={() => toggleActive.mutate({ id: pack.id, kind: "package", active: !pack.active })}>{pack.active ? "Deactivate" : "Activate"}</Button></div></article>)}</div>
        <div className="admin-create-package"><h3>Create a top-up package</h3><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"><div><Label>Code</Label><Input value={newPackage.code} onChange={(e) => setNewPackage((p) => ({...p,code:e.target.value}))} placeholder="topup-500" /></div><div><Label>Name</Label><Input value={newPackage.name} onChange={(e) => setNewPackage((p) => ({...p,name:e.target.value}))} placeholder="500 credits" /></div><div><Label>Price (platform currency)</Label><Input type="number" min="0.01" value={newPackage.price} onChange={(e) => setNewPackage((p) => ({...p,price:e.target.value}))} /></div><div><Label>Credits</Label><Input type="number" min="1" value={newPackage.credits} onChange={(e) => setNewPackage((p) => ({...p,credits:e.target.value}))} /></div><div className="flex items-end"><Button onClick={() => createPackage.mutate()} disabled={createPackage.isPending || !newPackage.code.trim() || !newPackage.name.trim() || !newPackage.price.trim()}>Create package</Button></div></div><div className="mt-3"><Label>Description</Label><Input value={newPackage.description} onChange={(e) => setNewPackage((p) => ({...p,description:e.target.value}))} placeholder="Optional package description" /></div></div>
      </section>
    </>}
    {editor && <div className="admin-editor-backdrop"><section className="admin-editor" role="dialog" aria-modal="true" aria-labelledby="admin-editor-title"><header><div><p className="portfolio-eyebrow">Edit catalogue item · version {editor.version}</p><h2 id="admin-editor-title">{editor.kind === "plan" ? "Edit service plan" : "Edit AI top-up"}</h2></div><Button size="icon" variant="ghost" onClick={() => setEditor(null)} aria-label="Close editor"><X /></Button></header>
      <div className="grid gap-3 sm:grid-cols-2"><div><Label>Name</Label><Input value={editor.name} onChange={(e) => setEditor({...editor,name:e.target.value})} /></div><div><Label>Price</Label><Input type="number" min="0.01" value={editor.price} onChange={(e) => setEditor({...editor,price:e.target.value})} /></div><div><Label>Currency</Label><Input maxLength={3} value={editor.currency} onChange={(e) => setEditor({...editor,currency:e.target.value.toUpperCase()})} /></div><div><Label>Currency precision</Label><Input type="number" min="0" max="8" value={editor.precision} onChange={(e) => setEditor({...editor,precision:e.target.value})} /></div><div><Label>{editor.kind === "plan" ? "Included AI credits" : "Credits"}</Label><Input type="number" min={editor.kind === "plan" ? 0 : 1} value={editor.credits} onChange={(e) => setEditor({...editor,credits:e.target.value})} /></div>{editor.kind === "plan" && <div><Label>Billing period</Label><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={editor.period} onChange={(e) => setEditor({...editor,period:e.target.value as "monthly" | "yearly"})}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></div>}</div>
      <div><Label>Description</Label><Input value={editor.description} onChange={(e) => setEditor({...editor,description:e.target.value})} /></div>
      {editor.kind === "plan" && <><div className="grid gap-3 sm:grid-cols-2"><div><Label>Images minimum</Label><Input type="number" min="0" value={editor.imageMin} onChange={(e) => setEditor({...editor,imageMin:e.target.value})} /></div><div><Label>Images maximum</Label><Input type="number" min="0" value={editor.imageMax} onChange={(e) => setEditor({...editor,imageMax:e.target.value})} /></div><div><Label>Videos minimum</Label><Input type="number" min="0" value={editor.videoMin} onChange={(e) => setEditor({...editor,videoMin:e.target.value})} /></div><div><Label>Videos maximum</Label><Input type="number" min="0" value={editor.videoMax} onChange={(e) => setEditor({...editor,videoMax:e.target.value})} /></div></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editor.shared} onChange={(e) => setEditor({...editor,shared:e.target.checked})} /> Premium shared intelligence access</label></>}
      <footer><Button variant="outline" onClick={() => setEditor(null)}>Cancel</Button><Button onClick={() => editor.kind === "plan" ? updatePlan.mutate(editor) : updatePackage.mutate(editor)} disabled={updatePlan.isPending || updatePackage.isPending}><Save className="mr-2 h-4 w-4" />Save new version</Button></footer>
      <p className="text-xs text-muted-foreground">Existing successful purchases retain their recorded amount and credit allocation. Pending subscription checkouts use the amount, credit and billing-period snapshot saved when checkout began.</p>
    </section></div>}
  </div></ShellPage>;
}
