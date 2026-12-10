import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Bot, LoaderCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app/app-shell";
import { Mascot, mascotUrl } from "./brand";
import { supabase } from "@/lib/supabase";
import { businessesQuery, useActiveBusiness } from "@/lib/business";
import { getPausedBusinessAgentTask, resumeBusinessAgentTask, runBusinessAgent } from "@/lib/agent.functions";
import { retryBusinessArtifact } from "@/lib/artifacts.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Message = { role: "user" | "assistant"; content: string };
type ConversationRow = { id: string; title: string; updated_at: string };
const starters = [
  "Help me understand a problem or opportunity worth exploring.",
  "Research a market, industry, customer need or competitor landscape.",
  "Evaluate an idea and identify the assumptions we should validate.",
  "Compare possible directions and recommend evidence-based next steps.",
];

export function ProductionWorkspace() {
  const qc = useQueryClient();
  const { businesses, active, isLoading: businessesLoading, error: businessesError } = useActiveBusiness();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [selectedWorkspaceItemId, setSelectedWorkspaceItemId] = useState<string | null>(() => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("workspaceItem"));
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [attachmentNotice, setAttachmentNotice] = useState("");
  const [uploading, setUploading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const newConversationRequested = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const account = useQuery({
    queryKey: ["kaliza-current-user"],
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) throw new Error("Your session has expired.");
      return data.user;
    },
  });
  const workspaceItems = useQuery({
    queryKey: ["kaliza-workspace-items", account.data?.id],
    enabled: !!account.data,
    queryFn: async () => {
      const { data, error } = await supabase.from("workspace_items")
        .select("id,kind,title,category,description,status,created_at,linked_business_id")
        .order("updated_at", { ascending: false }).limit(30);
      if (error) throw new Error("Your ideas and projects could not be loaded.");
      return data ?? [];
    },
  });
  const artifactConfig = useQuery({
    queryKey: ["business-artifact-config"],
    enabled: !!active,
    queryFn: async () => {
      const { data, error } = await supabase.from("platform_config")
        .select("business_artifact_max_size_bytes").eq("id", true).single();
      if (error) throw new Error("Document upload policy could not be loaded.");
      return data;
    },
  });
  const artifacts = useQuery({
    queryKey: ["business-artifacts", active?.id],
    enabled: !!active,
    refetchInterval: 20000,
    queryFn: async () => {
      const { data, error } = await supabase.from("business_artifacts")
        .select("id,file_name,mime_type,byte_size,processing_status,last_error,created_at")
        .eq("business_id", active!.id).order("created_at", { ascending: false }).limit(8);
      if (error) throw new Error("Business documents could not be loaded.");
      return data ?? [];
    },
  });
  const conversations = useQuery({
    queryKey: ["kaliza-conversations", active?.id],
    enabled: !!active,
    queryFn: async () => {
      const { data, error } = await supabase.from("business_conversations")
        .select("id,title,updated_at").eq("business_id", active!.id)
        .order("updated_at", { ascending: false }).limit(40);
      if (error) throw new Error("Your conversation history could not be loaded.");
      return (data ?? []) as ConversationRow[];
    },
  });
  const storedMessages = useQuery({
    queryKey: ["kaliza-messages", conversationId],
    enabled: !!conversationId,
    queryFn: async () => {
      const { data, error } = await supabase.from("business_messages")
        .select("role,content").eq("conversation_id", conversationId!)
        .order("created_at", { ascending: true }).limit(100);
      if (error) throw new Error("This conversation could not be loaded.");
      return (data ?? []) as Message[];
    },
  });
  const task = useQuery({
    queryKey: ["kaliza-agent-task", pendingTaskId],
    enabled: !!pendingTaskId,
    refetchInterval: 1800,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_tasks")
        .select("id,status,result_text,error_code").eq("id", pendingTaskId!).maybeSingle();
      if (error) throw new Error("The agent task status could not be checked.");
      return data;
    },
  });
  const pausedTask = useQuery({
    queryKey: ["kaliza-paused-agent-task", active?.id, conversationId],
    enabled: !!active && !!conversationId && !pendingTaskId,
    refetchInterval: 12000,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) return null;
      return getPausedBusinessAgentTask({ data: {
        accessToken: session.session.access_token,
        businessId: active!.id,
        conversationId: conversationId!,
      }});
    },
  });
  const resume = useMutation({
    mutationFn: async (taskId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again to continue this task.");
      return resumeBusinessAgentTask({ data: { accessToken: session.session.access_token, taskId } });
    },
    onSuccess: async (result, taskId) => {
      if (!result.ok) {
        setNotice(result.message);
        return;
      }
      setNotice("");
      setPendingTaskId(taskId);
      await qc.invalidateQueries({ queryKey: ["kaliza-paused-agent-task", active?.id, conversationId] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "The task could not be resumed."),
  });
  useEffect(() => {
    setMessages(conversationId ? storedMessages.data ?? [] : []);
  }, [conversationId, storedMessages.data]);
  useEffect(() => {
    if (!active || !conversations.isSuccess || conversationId || newConversationRequested.current) return;
    setConversationId(conversations.data[0]?.id ?? null);
  }, [active?.id, conversations.data, conversations.isSuccess, conversationId]);
  const previousBusinessId = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return;
    if (previousBusinessId.current && previousBusinessId.current !== active.id) {
      newConversationRequested.current = false;
      setConversationId(null);
      setMessages([]);
      setPendingTaskId(null);
      setNotice("");
      setAttachmentNotice("");
    }
    previousBusinessId.current = active.id;
  }, [active?.id]);
  useEffect(() => {
    const status = task.data?.status;
    if (!status || !pendingTaskId) return;
    if (status === "completed" || status === "needs_attention" || status === "failed" || status === "paused") {
      setPendingTaskId(null);
      void qc.invalidateQueries({ queryKey: ["kaliza-messages", conversationId] });
      void qc.invalidateQueries({ queryKey: ["kaliza-conversations", active?.id] });
      void qc.invalidateQueries({ queryKey: ["kaliza-paused-agent-task", active?.id, conversationId] });
      if (status === "needs_attention") setNotice("The response is available, but an operation needs administrator reconciliation.");
      if (status === "failed") setNotice("Kaliza could not complete that request. Please review the details and try again.");
      if (status === "paused") setNotice("Kaliza saved its progress. Continue this task when the provider or connection is available again.");
    }
  }, [task.data, pendingTaskId, conversationId, active?.id, qc]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, pendingTaskId, notice]);
  const send = useMutation({
    mutationFn: async ({ content, agentContent }: { content: string; agentContent: string }) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || !active) throw new Error("Sign in and select a business before messaging Kaliza.");
      return runBusinessAgent({ data: {
        accessToken: session.session.access_token,
        requestId: crypto.randomUUID(),
        businessId: active.id,
        conversationId,
        messages: [{ role: "user", content: agentContent }],
      }});
    },
    onMutate: ({ content }) => { setNotice(""); setMessages((current) => [...current, { role: "user", content }]); },
    onSuccess: async (result) => {
      if (!result.ok) {
        if ("conversationId" in result && result.conversationId) setConversationId(result.conversationId);
        setNotice(result.message);
        return;
      }
      newConversationRequested.current = false;
      setConversationId(result.conversationId);
      if ("reply" in result && typeof result.reply === "string") setMessages((current) => [...current, { role: "assistant", content: result.reply }]);
      else if ("taskId" in result && typeof result.taskId === "string") setPendingTaskId(result.taskId);
      if ("needsAttention" in result && result.needsAttention) setNotice("This request needs an operational review. The task has been flagged for reconciliation.");
      await qc.invalidateQueries({ queryKey: ["kaliza-conversations", active?.id] });
      await qc.invalidateQueries({ queryKey: businessesQuery.queryKey });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Your message could not be sent."),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || send.isPending || pendingTaskId || !active) return;
    setDraft("");
    const context = selectedWorkspaceItem ? `

[Separate workspace context — not an existing business]
Type: ${selectedWorkspaceItem.kind}
Title: ${selectedWorkspaceItem.title}
Category: ${selectedWorkspaceItem.category ?? "Not specified"}
Description: ${selectedWorkspaceItem.description ?? "Not provided"}
Treat this as a separate idea/project being explored by the user. Do not assume it belongs to the selected business unless the user says so.` : "";
    send.mutate({ content, agentContent: content + context });
  };
  const retryArtifact = useMutation({
    mutationFn: async (artifactId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return retryBusinessArtifact({ data: { accessToken: session.session.access_token, artifactId } });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["business-artifacts", active?.id] }),
  });
  const uploadDocument = async (file: File | null) => {
    if (!file || !active) return;
    setUploading(true);
    setAttachmentNotice("");
    try {
      const maxSize = Number(artifactConfig.data?.business_artifact_max_size_bytes ?? 0);
      if (!maxSize) throw new Error("Document upload policy is unavailable.");
      if (file.size > maxSize) throw new Error("This file exceeds the configured " + (maxSize / 1048576).toFixed(0) + " MB limit.");
      const extension = file.name.toLowerCase().split(".").pop() ?? "";
      const inferred: Record<string, string> = {
        pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv",
        json: "application/json", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
      };
      const mimeType = file.type || inferred[extension] || "";
      const allowed = ["application/pdf", "text/plain", "text/markdown", "text/csv", "application/json", "image/png", "image/jpeg", "image/webp"];
      if (!allowed.includes(mimeType)) throw new Error("Attach a PDF, text, Markdown, CSV, JSON or common image file.");
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) throw new Error("Sign in again.");
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
      const storagePath = active.id + "/" + userData.user.id + "/" + crypto.randomUUID() + "_" + safeName;
      const { error: uploadError } = await supabase.storage.from("business-artifacts")
        .upload(storagePath, file, { contentType: mimeType, upsert: false });
      if (uploadError) throw new Error("The document could not be uploaded.");
      const { error: recordError } = await supabase.from("business_artifacts").insert({
        business_id: active.id, uploaded_by: userData.user.id, storage_path: storagePath,
        file_name: file.name, mime_type: mimeType, byte_size: file.size,
      });
      if (recordError) {
        await supabase.storage.from("business-artifacts").remove([storagePath]);
        throw new Error("The uploaded file could not be registered.");
      }
      setAttachmentNotice(file.name + " uploaded. Kaliza is processing it for business knowledge.");
      await qc.invalidateQueries({ queryKey: ["business-artifacts", active.id] });
    } catch (error) {
      setAttachmentNotice(error instanceof Error ? error.message : "The document could not be uploaded.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };
  const selectedWorkspaceItem = workspaceItems.data?.find((item) => item.id === selectedWorkspaceItemId) ?? null;
  const newConversation = () => { newConversationRequested.current = true; setConversationId(null); setMessages([]); setPendingTaskId(null); setNotice(""); composerRef.current?.focus(); };
  const chooseConversation = (id: string) => { newConversationRequested.current = false; setConversationId(id); setNotice(""); };
  const signOut = async () => { await qc.cancelQueries(); qc.clear(); await supabase.auth.signOut(); window.location.assign("/login"); };
  const onboardingKickoff = useRef<string | null>(null);
  useEffect(() => {
    if (!active || new URLSearchParams(window.location.search).get("onboarding") !== "1") return;
    if (onboardingKickoff.current === active.id) return;
    onboardingKickoff.current = active.id;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    send.mutate("I'm setting up this business with you. Please help build an accurate picture of the business, its market, customers, products and goals. Ask one useful question at a time, adapt to my answers, and save stable facts I confirm. Review the business information you already have, then ask me the single most useful next question. Adapt follow-up questions to my answers, avoid repetition, and save stable facts I confirm. Keep it conversational; I can skip anything and continue later.");
  }, [active?.id, send.mutate]);
  const firstName = useMemo(() => {
    const name = String(account.data?.user_metadata?.["full_name"] ?? "").trim();
    return name.split(/\s+/)[0] || "there";
  }, [account.data]);
  if (businessesLoading || account.isLoading) return <main className="grid min-h-screen place-items-center text-sm text-muted-foreground">Loading your Kaliza workspace…</main>;
  if (businessesError) return <main className="mx-auto max-w-xl p-8"><h1 className="text-xl font-semibold">Your businesses could not be loaded</h1><p className="mt-2 text-sm text-muted-foreground">{businessesError instanceof Error ? businessesError.message : "Please refresh and try again."}</p></main>;
  if (!businesses.length) return <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-12">
    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bot /></div>
    <p className="text-sm font-semibold text-primary">Your intelligence workspace</p>
    <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight">Start with what you have.</h1>
    <p className="mt-3 text-sm leading-6 text-muted-foreground">You can explore an idea or develop a project before you have a business. Create a business workspace whenever you are ready to work with business-specific capabilities.</p>
    <div className="mt-6 flex flex-wrap gap-2">
      <Button onClick={() => { window.location.assign("/onboarding?mode=explore"); }}>Explore an opportunity</Button><Button variant="outline" onClick={() => { window.location.assign("/onboarding?mode=idea"); }}>Start with an idea</Button>
      <Button variant="outline" onClick={() => { window.location.assign("/onboarding?mode=business"); }}>Add a business</Button>
    </div>
    <section className="mt-10">
      <h2 className="text-sm font-semibold">Your ideas and projects</h2>
      {workspaceItems.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Loading your workspace…</p> :
        workspaceItems.error ? <p role="alert" className="mt-3 text-sm text-destructive">{workspaceItems.error.message}</p> :
        workspaceItems.data?.length ? <div className="mt-3 space-y-2">{workspaceItems.data.map((item) => <article key={item.id} className="rounded-xl border border-border bg-card p-4"><div className="flex items-center justify-between gap-3"><h3 className="font-medium">{item.title}</h3><span className="text-xs capitalize text-muted-foreground">{item.kind}</span></div>{item.category && <p className="mt-1 text-xs text-muted-foreground">{item.category}</p>}{item.description && <p className="mt-2 text-sm text-muted-foreground">{item.description}</p>}<div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => { window.location.assign("/onboarding?mode=business&workspaceItem=" + encodeURIComponent(item.id)); }}>Develop into a business</Button></div></article>)}</div> :
        <p className="mt-3 text-sm text-muted-foreground">Nothing saved yet. Start with a question, an idea or a project.</p>}
    </section>
    <button className="mt-8 w-fit text-sm text-muted-foreground underline" onClick={signOut}>Sign out</button>
  </main>;
  const history = <>
    <div className="side-label">Recent conversations</div>
    {(conversations.data ?? []).map((item) => <Button key={item.id} variant="ghost" className={`side-item ${conversationId === item.id ? "active" : ""}`} onClick={() => chooseConversation(item.id)}><span className="truncate">{item.title || "New conversation"}</span></Button>)}
    {!conversations.data?.length && <p className="px-3 py-2 text-xs text-muted-foreground">Your conversations will appear here.</p>}
    {!!workspaceItems.data?.length && <><div className="side-label mt-4">Ideas & projects</div>{workspaceItems.data.slice(0, 8).map((item) => <div key={item.id} className="px-2 py-1"><button onClick={() => { setSelectedWorkspaceItemId(item.id); newConversation(); }} className={`block w-full rounded-md px-2 py-2 text-left hover:bg-muted ${selectedWorkspaceItemId === item.id ? "bg-muted" : ""}`}><p className="truncate text-xs font-medium">{item.title}</p><p className="text-[11px] capitalize text-muted-foreground">{item.kind}{item.category ? " · " + item.category : ""}{item.linked_business_id ? " · linked" : ""}</p></button></div>)}</>}
  </>;
  const busy = send.isPending || !!pendingTaskId || resume.isPending;
  const empty = messages.length === 0;
  return <AppShell sidebarTop={history} onNewConversation={newConversation} empty={empty}
    title={empty ? undefined : <span className="truncate font-semibold">{active?.name}</span>}
    headerActions={<span className="desktop-only text-sm text-muted-foreground">Good to see you, {firstName}</span>}>
    <div className="workspace-body" >
      {selectedWorkspaceItem && <div className="mx-auto mt-3 flex max-w-3xl items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm"><div className="min-w-0"><p className="text-xs text-muted-foreground">Working context · {selectedWorkspaceItem.kind}</p><p className="truncate font-medium">{selectedWorkspaceItem.title}</p></div><button className="shrink-0 text-xs text-muted-foreground underline" onClick={() => { setSelectedWorkspaceItemId(null); window.history.replaceState(window.history.state, "", window.location.pathname); }}>Clear context</button></div>}
      {empty ? <div className="welcome"><div className="welcome-intro">
        <Mascot />
        <h1>What should we understand about {active?.name ?? "your business"}?</h1>
        <p className="welcome-sub">Explore your business, market, opportunities and decisions. I’ll use available business context and verified data, explain what supports my findings, and ask before consequential action.</p>
      </div></div> : <div className="messages">
        {messages.map((m, index) => <article key={index} className={`message ${m.role === "user" ? "user-message" : ""}`}>
          {m.role === "user" ? <div className="user-bubble">{m.content}</div> : <div className="w-full">
            <div className="agent-message-head"><img src={mascotUrl} alt="" /><span>Kaliza</span></div>
            <p className="agent-text whitespace-pre-wrap break-words">{m.content}</p>
          </div>}
        </article>)}
        {pendingTaskId && <div className="thinking" role="status" aria-label="Kaliza is working"><div className="agent-message-head"><img src={mascotUrl} alt="" /><span>Kaliza</span></div><p className="text-sm text-muted-foreground">{task.data?.status === "processing" ? "Kaliza is working on your request…" : "Kaliza is preparing your response…"}</p></div>}
        {pausedTask.data && !pendingTaskId && <div className="notice flex flex-col gap-2">
          <p>Kaliza saved this task's progress. Completed work is preserved; continue from the last safe checkpoint.</p>
          <Button type="button" size="sm" variant="outline" disabled={resume.isPending} onClick={() => resume.mutate(pausedTask.data!.id)}>
            {resume.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : null}
            Continue task
          </Button>
        </div>}
        {notice && <div role="status" className="notice">{notice}</div>}
        <div ref={endRef} />
      </div>}
    </div>
    <div className="composer-region"><div className="composer-wrap">
      {artifacts.data?.length ? <div className="mb-2 rounded-xl border border-border/70 bg-card p-3">
        <p className="mb-2 text-xs font-semibold text-muted-foreground">Business documents</p>
        <div className="space-y-2">{artifacts.data.slice(0, 4).map((file) => <div key={file.id} className="flex items-center justify-between gap-3 text-xs">
          <span className="min-w-0 truncate">{file.file_name}</span>
          <span className="shrink-0 text-muted-foreground">{file.processing_status === "completed" ? "Ready" : file.processing_status === "failed" ? "Needs retry" : "Processing"}</span>
          {file.processing_status === "failed" && <button type="button" onClick={() => retryArtifact.mutate(file.id)} disabled={retryArtifact.isPending} className="shrink-0 underline">Retry</button>}
        </div>)}</div>
      </div> : null}
      <form className="composer" onSubmit={submit}>
        <input ref={fileInputRef} type="file" className="hidden" accept=".pdf,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp" onChange={(e) => void uploadDocument(e.target.files?.[0] ?? null)} />
        <textarea ref={composerRef} aria-label="Message Kaliza" value={draft} rows={1} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const value = draft.trim(); if (value && !busy) { setDraft(""); send.mutate(value); } } }} placeholder="Ask about your business, market or opportunities…" />
        <div className="composer-tools">
          <div className="flex min-w-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={() => fileInputRef.current?.click()} disabled={uploading || !artifactConfig.data} aria-label="Attach business document" title="Attach business document">{uploading ? <LoaderCircle className="animate-spin" /> : <Plus />}</Button>
            <span className="truncate text-xs text-muted-foreground">{attachmentNotice || "Enter to send · Shift + Enter for a new line"}</span>
          </div>
          <Button size="icon" className="send-button" type="submit" disabled={!draft.trim() || busy} aria-label="Send message"><ArrowUp /></Button>
        </div>
      </form>
      {empty && <div className="welcome-extras"><div className="starter-grid">
        {starters.map((s) => <Button key={s} variant="ghost" className="starter-card" onClick={() => send.mutate(s)} disabled={busy}><span className="starter-text"><span>{s}</span></span></Button>)}
      </div></div>}
      <p className="pt-2 text-center text-xs text-muted-foreground">Kaliza distinguishes available evidence from hypotheses. Review consequential actions before authorizing them.</p>
    </div></div>
  </AppShell>;
}
