import { createFileRoute, redirect } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/lib/supabase";
import { setActiveBusiness, businessesQuery } from "@/lib/business";
import { seedBusinessKnowledge } from "@/lib/onboarding-memory.functions";
import { toMinorUnits } from "@/lib/finance";

export const Route = createFileRoute("/onboarding")({
  ssr: false,
  beforeLoad: async () => { const { data } = await supabase.auth.getSession(); if (!data.session) throw redirect({ to: "/login" }); },
  head: () => ({
    meta: [
      { title: "Start with an idea, project or business — Kaliza" },
      { property: "og:title", content: "Explore ideas, projects and businesses with Kaliza" },
      { property: "og:description", content: "Start with an idea, project or business and build context for informed decisions with Kaliza." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "description",
        content: "Create your business profile so Kaliza can build context for relevant intelligence and research.",
      },
    ],
  }),
  component: Onboarding,
});

type StartMode = "explore" | "idea" | "project" | "business";
type Values = {
  name: string;
  business_type: string;
  description: string;
  initial_budget: string;
};

function Onboarding() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<StartMode>(() => {
    if (typeof window === "undefined") return "idea";
    const requested = new URLSearchParams(window.location.search).get("mode");
    return requested === "explore" || requested === "idea" || requested === "project" || requested === "business" ? requested : "idea";
  });
  const [values, setValues] = useState<Values>({
    name: "",
    business_type: "",
    description: "",
    initial_budget: "",
  });
  const [draftUserId, setDraftUserId] = useState<string | null>(null);
  const [currency, setCurrency] = useState("platform currency");
  const [currencyPrecision, setCurrencyPrecision] = useState<number | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftSaveState, setDraftSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    let cancelled = false;
    async function loadDraft() {
      const { data: authData } = await supabase.auth.getUser();
      const userId = authData.user?.id;
      if (!userId) {
        if (!cancelled) setDraftLoaded(true);
        return;
      }
      const [{ data: draft }, { data: platformConfig }] = await Promise.all([
        supabase.from("business_onboarding_drafts").select("profile").eq("user_id", userId).maybeSingle(),
        supabase.from("platform_config").select("currency,currency_precision").eq("id", true).single(),
      ]);
      if (!cancelled) {
        setDraftUserId(userId);
        if (platformConfig) {
          setCurrency(String(platformConfig.currency));
          setCurrencyPrecision(Number(platformConfig.currency_precision));
        }
        if (draft?.profile) {
          const profile = draft.profile as Partial<Values>;
          setValues((current) => ({ ...current, ...profile }));
        }
        setDraftLoaded(true);
      }
    }
    void loadDraft();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!draftLoaded || !draftUserId) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setDraftSaveState("saving");
      const { error } = await supabase.from("business_onboarding_drafts").upsert(
        {
          user_id: draftUserId,
          profile: values,
          current_step: 0,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
      if (!cancelled) setDraftSaveState(error ? "error" : "saved");
    }, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draftLoaded, draftUserId, values]);

  const create = useMutation({
    mutationFn: async () => {
      const name = values.name.trim();
      if (!name && mode !== "explore") throw new Error(mode === "business" ? "Add your business name to continue." : "Add a working title to continue.");
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new Error("Your session has expired. Sign in again.");

      if (mode !== "business") {
        const { data: item, error: itemError } = await supabase.from("workspace_items").insert({
          owner_id: auth.user.id, kind: mode === "explore" ? "exploration" : mode, title: name || "Open exploration",
          category: values.business_type.trim() || null,
          description: values.description.trim() || null, status: "active",
        }).select("id").single();
        if (itemError || !item) throw new Error("We couldn't save your starting point. Please try again.");
        return { kind: mode, id: item.id as string };
      }

      const profile = {
        name,
        ...(values.business_type.trim() ? { business_type: values.business_type.trim() } : {}),
        ...(values.description.trim() ? { description: values.description.trim() } : {}),
      };
      let budget: number | null = null;
      if (values.initial_budget.trim()) {
        if (currencyPrecision === null || !Number.isInteger(currencyPrecision) || currencyPrecision < 0 || currencyPrecision > 4)
          throw new Error("The platform currency settings are unavailable. Try again later.");
        budget = toMinorUnits(Number(values.initial_budget), currencyPrecision);
        if (!Number.isSafeInteger(budget) || budget < 0) throw new Error("Enter a valid starting budget.");
      }

      const { data: business, error } = await supabase
        .from("businesses")
        .insert({
          ...profile,
          initial_budget_minor: budget,
          initial_budget_currency: budget === null ? null : currency,
          owner_id: auth.user.id,
        })
        .select("id")
        .single();
      if (error || !business) throw new Error("We couldn't save your business. Please try again.");

      const { data: session } = await supabase.auth.getSession();
      if (session.session) {
        try {
          await seedBusinessKnowledge({
            data: { accessToken: session.session.access_token, businessId: business.id, profile },
          });
        } catch (memoryError) {
          console.error("Business onboarding knowledge seeding failed", memoryError);
        }
      }
      const sourceWorkspaceItemId = new URLSearchParams(window.location.search).get("workspaceItem");
      if (sourceWorkspaceItemId) {
        const { data: linkedItem, error: linkError } = await supabase.from("workspace_items").update({ linked_business_id: business.id, status: "converted" }).eq("id", sourceWorkspaceItemId).eq("owner_id", auth.user.id).select("id").maybeSingle();
        if (linkError || !linkedItem) throw new Error("Your business was created, but Kaliza could not link the selected idea or project. You can link it later from your workspace.");
      }
      await supabase.from("business_onboarding_drafts").delete().eq("user_id", auth.user.id);
      return { kind: "business" as const, id: business.id as string };
    },
    onSuccess: async (created) => {
      if (created.kind !== "business") { window.location.assign("/?workspaceItem=" + encodeURIComponent(created.id)); return; }
      setActiveBusiness(created.id);
      await qc.invalidateQueries({ queryKey: businessesQuery.queryKey });
      window.location.assign("/?onboarding=1");
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!create.isPending && (mode === "explore" || values.name.trim())) create.mutate();
  }

  if (!draftLoaded) {
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-12rem)] max-w-2xl items-center justify-center py-8">
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Restoring your workspace setup…
        </div>
      </div>
    );
  }

  return (
    <div className="onboarding-page mx-auto flex min-h-[calc(100dvh-12rem)] max-w-2xl flex-col justify-center py-8">
      <div className="mb-8 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-midnight">
          <Sparkles className="h-5 w-5 text-mint" />
        </span>
        <div>
          <p className="text-sm font-semibold">Start with what you have</p>
          <p className="text-xs text-muted-foreground">An idea, a project or an existing business. You can change direction as you learn.</p>
        </div>
      </div>

      <div className="space-y-3">
        <h1 className="font-serif text-3xl font-medium tracking-tight">Where would you like to begin?</h1>
        <p className="max-w-xl text-sm leading-6 text-muted-foreground">Bring an idea, a problem, a project or an existing business. Start small; ideas can develop into projects and businesses without losing their history.</p>
      </div>

      <form onSubmit={submit} className="mt-8 space-y-5">
        <div className="grid grid-cols-3 gap-2">
          {(["explore", "idea", "project", "business"] as const).map((option) => <button key={option} type="button" onClick={() => setMode(option)} aria-pressed={mode === option} className={`rounded-xl border px-3 py-3 text-left text-sm capitalize transition ${mode === option ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted"}`}>{option}</button>)}
        </div>
        <div className="space-y-2">
          <label htmlFor="business-name" className="text-sm font-medium">{mode === "business" ? "Business name" : mode === "idea" ? "What's your idea?" : mode === "project" ? "What are you building?" : "What would you like to explore?"}</label>
          <Input
            id="business-name"
            autoFocus
            {...(mode !== "explore" ? { required: true } : {})}
            maxLength={160}
            placeholder={mode === "business" ? "e.g. Umucyo Coffee" : mode === "idea" ? "e.g. Affordable home energy" : mode === "project" ? "e.g. Community delivery platform" : "Optional: a topic, problem or area of interest"}
            value={values.name}
            onChange={(event) => setValues((old) => ({ ...old, name: event.target.value }))}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="business-type" className="text-sm font-medium">{mode === "business" ? "What kind of business is it?" : "Area or category"} <span className="text-muted-foreground">(optional)</span></label>
          <Input
            id="business-type"
            maxLength={160}
            placeholder={mode === "business" ? "Restaurant, retail shop, salon, software company…" : "The problem, market or field this relates to…"}
            value={values.business_type}
            onChange={(event) => setValues((old) => ({ ...old, business_type: event.target.value }))}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="business-description" className="text-sm font-medium">{mode === "business" ? "What do you offer?" : "Tell us a little more"} <span className="text-muted-foreground">(optional)</span></label>
          <Textarea
            id="business-description"
            rows={3}
            maxLength={5000}
            placeholder="A short description in your own words…"
            value={values.description}
            onChange={(event) => setValues((old) => ({ ...old, description: event.target.value }))}
          />
        </div>
        {mode === "business" && <div className="space-y-2">
          <label htmlFor="initial-budget" className="text-sm font-medium">Optional advertising test budget <span className="text-muted-foreground">(optional)</span></label>
          <Input
            id="initial-budget"
            type="number"
            min="0"
            step={currencyPrecision === null ? "any" : 10 ** -currencyPrecision}
            placeholder={`Amount in ${currency}`}
            value={values.initial_budget}
            onChange={(event) => setValues((old) => ({ ...old, initial_budget: event.target.value }))}
          />
          <p className="text-xs text-muted-foreground">Only used as context if you later explore advertising. This does not deposit money or authorize a campaign.</p>
        </div>}
        {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
        <Button type="submit" className="w-full sm:w-auto" disabled={create.isPending || (mode !== "explore" && !values.name.trim())}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {create.isPending ? "Saving your starting point…" : mode === "business" ? "Create business workspace" : mode === "idea" ? "Save my idea" : mode === "project" ? "Create my project" : "Start exploring"}
        </Button>
        <p className="text-xs text-muted-foreground">
          {draftSaveState === "saving" && "Saving your progress…"}
          {draftSaveState === "saved" && "Your progress is saved privately."}
          {draftSaveState === "error" && "Your draft could not be saved yet; keep this page open and try again."}
        </p>
      </form>
    </div>
  );
}
