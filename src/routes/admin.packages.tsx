import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit3, Package, Save, ShieldCheck, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pageHead } from "@/features/public/public";
import { supabase } from "@/lib/supabase";
import { assertAdminRouteAccess } from "@/lib/admin.functions";
import { createAiCreditPackage, getAdminBillingCatalogue, setBillingItemActive, updateAiCreditPackage, updateSubscriptionPlan } from "@/lib/admin-billing.functions";

type Plan = {
  id: string; code: string; name: string; description: string | null; price_minor: number; currency: string; currency_precision: number;
  billing_period: "monthly" | "yearly"; included_credits: number; entitlements: Record<string, unknown> | null; active: boolean; pricing_version: number;
  image_commitment_min: number | null; image_commitment_max: number | null; video_commitment_min: number | null; video_commitment_max: number | null;
};
type CreditPackage = { id: string; code: string; name: string; description: string | null; price_minor: number; currency: string; currency_precision: number; credits: number; active: boolean; pricing_version: number };
type Editor = { kind: "plan" | "package"; id: string; version: number; name: string; description: string; price: string; currency: string; precision: string; credits: string; period: "monthly" | "yearly"; shared: boolean; imageMin: string; imageMax: string; videoMin: string; videoMax: string; visible: boolean; duration: string; resolution: string; sound: boolean; extras: string };

export const Route = createFileRoute("/admin/packages")({
  ssr: false,
  head: () => pageHead("Admin packages", "Manage Kaliza subscription prices, production allowances and package availability."),
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
    await assertAdminRouteAccess({ data: { accessToken: data.session.access_token } });
    throw redirect({ to: "/admin", hash: "admin-packages" });
  },
  component: () => null,
});


function decimalPrice(minor: number, precision: number) { return (Number(minor) / Math.pow(10, precision)).toFixed(precision); }

export function AdminPackagesPanel() {
  const qc = useQueryClient();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [newPackage, setNewPackage] = useState({ code: "", name: "", description: "", price: "", credits: "100" });
  const catalogue = useQuery({
    queryKey: ["admin-billing-items"],
    queryFn: async () => {
      const session = await supabase.auth.getSession();
      if (!session.data.session) throw new Error("Sign in again.");
      return getAdminBillingCatalogue({ data: { accessToken: session.data.session.access_token } });
    },
  });
  const refresh = async () => { await Promise.all([["admin-billing-items"], ["public-subscription-plans"], ["billing-catalogue"]].map(queryKey => qc.invalidateQueries({queryKey}))); };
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
        publicVisible: form.visible, videoDurationSeconds: commitment(form.duration),
        videoResolution: form.resolution.trim() || null, videoSound: form.videoMax === "0" ? null : form.sound,
        otherEntitlements: JSON.parse(form.extras || "{}"),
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
      const config = catalogue.data?.config;
      if (!config) throw new Error("Platform currency configuration is unavailable.");
      const price = Number(newPackage.price), credits = Number(newPackage.credits);
      if (!newPackage.code.trim() || !newPackage.name.trim() || !Number.isFinite(price) || price <= 0 || !Number.isInteger(credits) || credits <= 0) throw new Error("Complete all top-up package fields.");
      return createAiCreditPackage({ data: { accessToken: session.data.session.access_token, code: newPackage.code.trim().toLowerCase(), name: newPackage.name.trim(), description: newPackage.description, priceMinor: Math.round(price * Math.pow(10, config.currency_precision)), currency: config.currency, currencyPrecision: config.currency_precision, credits } });
    },
    onSuccess: async () => { setNewPackage({ code: "", name: "", description: "", price: "", credits: "100" }); setNotice("AI top-up package created."); setErrorText(null); await refresh(); },
    onError: (error) => setErrorText(error instanceof Error ? error.message : "Package creation failed."),
  });

  function editPlan(plan: Plan) {
    setEditor({ kind: "plan", id: plan.id, version: plan.pricing_version ?? 1, name: plan.name, description: plan.description ?? "", price: decimalPrice(plan.price_minor, plan.currency_precision), currency: plan.currency, precision: String(plan.currency_precision), credits: String(plan.included_credits), period: plan.billing_period, shared: plan.entitlements?.["shared_intelligence"] === true, imageMin: plan.image_commitment_min == null ? "" : String(plan.image_commitment_min), imageMax: plan.image_commitment_max == null ? "" : String(plan.image_commitment_max), videoMin: plan.video_commitment_min == null ? "" : String(plan.video_commitment_min), videoMax: plan.video_commitment_max == null ? "" : String(plan.video_commitment_max), visible: plan.entitlements?.["public_visible"] !== false, duration: String(plan.entitlements?.["video_duration_seconds"] ?? ""), resolution: String(plan.entitlements?.["video_resolution"] ?? ""), sound: plan.entitlements?.["video_sound"] === true, extras: JSON.stringify(Object.fromEntries(Object.entries(plan.entitlements ?? {}).filter(([key]) => !["shared_intelligence","public_visible","video_duration_seconds","video_resolution","video_sound","connected_account_allowance"].includes(key))), null, 2) });
  }
  function editCreditPackage(pack: CreditPackage) {
    setEditor({ kind: "package", id: pack.id, version: pack.pricing_version ?? 1, name: pack.name, description: pack.description ?? "", price: decimalPrice(pack.price_minor, pack.currency_precision), currency: pack.currency, precision: String(pack.currency_precision), credits: String(pack.credits), period: "monthly", shared: false, imageMin: "", imageMax: "", videoMin: "", videoMax: "", visible: true, duration: "", resolution: "", sound: false, extras: "{}" });
  }
  const currencySymbol = (currency: string) => currency;
  const hasVideoAllowance = editor?.kind === "plan" && Number(editor.videoMax) > 0;

  return <div className="account-page admin-packages-page">
    <header className="portfolio-heading"><div><p className="portfolio-eyebrow">Commercial catalogue</p><h1>Packages & pricing</h1><p>Change what new customers purchase. Pricing edits are versioned and recorded in the administrator audit log.</p></div></header>
    {notice && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">{notice}</p>}
    {errorText && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{errorText}</p>}
    {catalogue.isLoading ? <div className="portfolio-state">Loading pricing catalogue…</div> : catalogue.isError ? <div role="alert" className="portfolio-error">Pricing catalogue could not be loaded.</div> : <>
      <section className="portfolio-panel"><div className="portfolio-panel-heading"><div><h2>Service subscription plans</h2><p>Monthly or yearly service packages and their included production commitments.</p></div><ShieldCheck className="h-5 w-5 text-primary" /></div>
        <div className="admin-price-list">{(catalogue.data?.plans ?? []).filter((plan) => plan.active).map((plan) => <article key={plan.id} className="admin-price-item"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong>{plan.name}</strong><span className={plan.active ? "portfolio-tag paid" : "portfolio-tag"}>{plan.active ? "Available" : "Inactive"}</span><span className="portfolio-tag">{plan.entitlements?.["public_visible"] === false ? "Hidden from public pricing" : "Public"}</span><span className="portfolio-tag">v{plan.pricing_version ?? 1}</span></div><p>{currencySymbol(plan.currency)} {decimalPrice(plan.price_minor, plan.currency_precision)} / {plan.billing_period} · {plan.included_credits.toLocaleString()} AI credits</p><small>{plan.image_commitment_min ?? "—"}–{plan.image_commitment_max ?? "—"} images · {plan.video_commitment_min ?? "—"}–{plan.video_commitment_max ?? "—"} videos</small></div><div className="flex shrink-0 flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => editPlan(plan)}><Edit3 className="mr-1.5 h-3.5 w-3.5" />Edit</Button><Button size="sm" variant="ghost" onClick={() => toggleActive.mutate({ id: plan.id, kind: "plan", active: !plan.active })}>{plan.active ? "Deactivate" : "Activate"}</Button></div></article>)}</div>
        {(catalogue.data?.plans ?? []).some((plan) => !plan.active) && <details className="mt-4 rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm font-medium">Archived legacy plans</summary><p className="my-2 text-xs text-muted-foreground">Historical catalogue records retained for audit and existing purchase references. They are not available for new purchases and cannot be edited here.</p><div className="admin-price-list">{(catalogue.data?.plans ?? []).filter((plan) => !plan.active).map((plan) => <article key={plan.id} className="admin-price-item"><div className="min-w-0"><strong>{plan.name} · {plan.code}</strong><p>{plan.currency} {decimalPrice(plan.price_minor, plan.currency_precision)} / {plan.billing_period}</p><small>Archived · not offered to new customers</small></div></article>)}</div></details>}
      </section>
      <section className="portfolio-panel"><div className="portfolio-panel-heading"><div><h2>AI credit top-ups</h2><p>One-time credit purchases. These do not change advertising funds or subscription terms.</p></div><Package className="h-5 w-5 text-primary" /></div>
        <div className="admin-price-list">{(catalogue.data?.packages ?? []).map((pack) => <article key={pack.id} className="admin-price-item"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong>{pack.name}</strong><span className={pack.active ? "portfolio-tag paid" : "portfolio-tag"}>{pack.active ? "Available" : "Inactive"}</span><span className="portfolio-tag">v{pack.pricing_version ?? 1}</span></div><p>{pack.currency} {decimalPrice(pack.price_minor, pack.currency_precision)} · {pack.credits.toLocaleString()} credits</p><small>{pack.description || "No description provided."}</small></div><div className="flex shrink-0 flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => editCreditPackage(pack)}><Edit3 className="mr-1.5 h-3.5 w-3.5" />Edit</Button><Button size="sm" variant="ghost" onClick={() => toggleActive.mutate({ id: pack.id, kind: "package", active: !pack.active })}>{pack.active ? "Deactivate" : "Activate"}</Button></div></article>)}</div>
        <div className="admin-create-package"><h3>Create a top-up package</h3><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"><div><Label>Code</Label><Input value={newPackage.code} onChange={(e) => setNewPackage((p) => ({...p,code:e.target.value}))} placeholder="topup-500" /></div><div><Label>Name</Label><Input value={newPackage.name} onChange={(e) => setNewPackage((p) => ({...p,name:e.target.value}))} placeholder="500 credits" /></div><div><Label>Price (platform currency)</Label><Input type="number" min="0.01" value={newPackage.price} onChange={(e) => setNewPackage((p) => ({...p,price:e.target.value}))} /></div><div><Label>Credits</Label><Input type="number" min="1" value={newPackage.credits} onChange={(e) => setNewPackage((p) => ({...p,credits:e.target.value}))} /></div><div className="flex items-end"><Button onClick={() => createPackage.mutate()} disabled={createPackage.isPending || !newPackage.code.trim() || !newPackage.name.trim() || !newPackage.price.trim()}>Create package</Button></div></div><div className="mt-3"><Label>Description</Label><Input value={newPackage.description} onChange={(e) => setNewPackage((p) => ({...p,description:e.target.value}))} placeholder="Optional package description" /></div></div>
      </section>
    </>}
    {editor && <div className="admin-editor-backdrop"><section className="admin-editor" role="dialog" aria-modal="true" aria-labelledby="admin-editor-title"><header><div><p className="portfolio-eyebrow">Edit catalogue item · version {editor.version}</p><h2 id="admin-editor-title">{editor.kind === "plan" ? "Edit service plan" : "Edit AI top-up"}</h2></div><Button size="icon" variant="ghost" onClick={() => setEditor(null)} aria-label="Close editor"><X /></Button></header>
      <div className="grid gap-3 sm:grid-cols-2"><div><Label>Name</Label><Input value={editor.name} onChange={(e) => setEditor({...editor,name:e.target.value})} /></div><div><Label>Price</Label><Input type="number" min="0.01" value={editor.price} onChange={(e) => setEditor({...editor,price:e.target.value})} /></div><div><Label>Currency</Label><Input maxLength={3} value={editor.currency} onChange={(e) => setEditor({...editor,currency:e.target.value.toUpperCase()})} /></div><div><Label>Currency precision</Label><Input type="number" min="0" max="8" value={editor.precision} onChange={(e) => setEditor({...editor,precision:e.target.value})} /></div><div><Label>{editor.kind === "plan" ? "AI operating allowance (existing credits)" : "Credits"}</Label><Input type="number" min={editor.kind === "plan" ? 0 : 1} value={editor.credits} onChange={(e) => setEditor({...editor,credits:e.target.value})} /></div>{editor.kind === "plan" && <div><Label>Billing period</Label><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={editor.period} onChange={(e) => setEditor({...editor,period:e.target.value as "monthly" | "yearly"})}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></div>}</div>
      <div><Label>Description</Label><Input value={editor.description} onChange={(e) => setEditor({...editor,description:e.target.value})} /></div>
      {editor.kind === "plan" && <><div className="grid gap-3 sm:grid-cols-2"><div><Label>Images minimum</Label><Input type="number" min="0" value={editor.imageMin} onChange={(e) => setEditor({...editor,imageMin:e.target.value})} /></div><div><Label>Images maximum</Label><Input type="number" min="0" value={editor.imageMax} onChange={(e) => setEditor({...editor,imageMax:e.target.value})} /></div><div><Label>Videos minimum</Label><Input type="number" min="0" value={editor.videoMin} onChange={(e) => setEditor({...editor,videoMin:e.target.value})} /></div><div><Label>Videos maximum</Label><Input type="number" min="0" value={editor.videoMax} onChange={(e) => setEditor({...editor,videoMax:e.target.value})} /></div></div>{hasVideoAllowance && <><div className="grid gap-3 sm:grid-cols-2"><div><Label>Video duration (seconds)</Label><Input type="number" min="1" value={editor.duration} onChange={(e) => setEditor({...editor,duration:e.target.value})} /></div><div><Label>Video resolution</Label><Input value={editor.resolution} onChange={(e) => setEditor({...editor,resolution:e.target.value})} /></div></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editor.sound} onChange={(e) => setEditor({...editor,sound:e.target.checked})} /> Video with sound</label></>}<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editor.visible} onChange={(e) => setEditor({...editor,visible:e.target.checked})} /> Visible on public pricing page</label><div><Label>Other entitlements and operational limits (JSON)</Label><textarea aria-label="Other entitlements and operational limits" className="min-h-32 w-full rounded-md border border-input bg-background p-3 font-mono text-sm" value={editor.extras} onChange={(e) => setEditor({...editor,extras:e.target.value})} /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editor.shared} onChange={(e) => setEditor({...editor,shared:e.target.checked})} /> Premium shared intelligence access</label></>}
      <footer><Button variant="outline" onClick={() => setEditor(null)}>Cancel</Button><Button onClick={() => editor.kind === "plan" ? updatePlan.mutate(editor) : updatePackage.mutate(editor)} disabled={updatePlan.isPending || updatePackage.isPending}><Save className="mr-2 h-4 w-4" />Save new version</Button></footer>
      <p className="text-xs text-muted-foreground">Existing successful purchases retain their recorded amount and credit allocation. Pending subscription checkouts use the amount, credit and billing-period snapshot saved when checkout began.</p>
    </section></div>}
  </div>;
}
