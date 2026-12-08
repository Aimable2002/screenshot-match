import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUp, Bell, Bot, ChevronDown, LoaderCircle, LogOut, Menu, MessageSquarePlus, Paperclip, Plus, Settings, ShieldCheck, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { businessesQuery, setActiveBusiness, useActiveBusiness } from "@/lib/business";
import { runBusinessAgent } from "@/lib/agent.functions";
import { retryBusinessArtifact } from "@/lib/artifacts.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Message = { role: "user" | "assistant"; content: string };
type ConversationRow = { id: string; title: string; updated_at: string };
const starters = [
  "Understand my business and identify the biggest growth opportunity.",
  "Review my advertising performance and explain what the numbers mean.",
  "Help me plan a Facebook and Instagram campaign.",
  "What should we test next to grow this business?",
];

export function ProductionWorkspace() {
  const qc = useQueryClient();
  const { businesses, active, isLoading: businessesLoading, error: businessesError } = useActiveBusiness();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [businessMenuOpen, setBusinessMenuOpen] = useState(false);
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
  const adminAccess = useQuery({
    queryKey: ["kaliza-admin-access", account.data?.id],
    enabled: !!account.data,
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("role")
        .eq("user_id", account.data!.id).eq("role", "admin").maybeSingle();
      if (error) throw new Error("Administrator access could not be checked.");
      return !!data;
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
    if (status === "completed" || status === "needs_attention" || status === "failed") {
      setPendingTaskId(null);
      void qc.invalidateQueries({ queryKey: ["kaliza-messages", conversationId] });
      void qc.invalidateQueries({ queryKey: ["kaliza-conversations", active?.id] });
      if (status === "needs_attention") setNotice("The response is available, but an operation needs administrator reconciliation.");
      if (status === "failed") setNotice("Kaliza could not complete that request. Please review the details and try again.");
    }
  }, [task.data, pendingTaskId, conversationId, active?.id, qc]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, pendingTaskId, notice]);
  const send = useMutation({
    mutationFn: async (content: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || !active) throw new Error("Sign in and select a business before messaging Kaliza.");
      return runBusinessAgent({ data: {
        accessToken: session.session.access_token,
        requestId: crypto.randomUUID(),
        businessId: active.id,
        conversationId,
        messages: [{ role: "user", content }],
      }});
    },
    onMutate: (content) => { setNotice(""); setMessages((current) => [...current, { role: "user", content }]); },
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
    send.mutate(content);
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
  const newConversation = () => { newConversationRequested.current = true; setConversationId(null); setMessages([]); setPendingTaskId(null); setNotice(""); composerRef.current?.focus(); };
  const chooseConversation = (id: string) => { newConversationRequested.current = false; setConversationId(id); setNotice(""); setMenuOpen(false); };
  const signOut = async () => { await qc.cancelQueries(); qc.clear(); await supabase.auth.signOut(); window.location.assign("/login"); };
  const onboardingKickoff = useRef<string | null>(null);
  useEffect(() => {
    if (!active || new URLSearchParams(window.location.search).get("onboarding") !== "1") return;
    if (onboardingKickoff.current === active.id) return;
    onboardingKickoff.current = active.id;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    send.mutate("I'm setting up this business with you. Please guide me through onboarding as my growth manager. Review the business information you already have, then ask me the single most useful next question. Adapt follow-up questions to my answers, avoid repetition, and save stable facts I confirm. Keep it conversational; I can skip anything and continue later.");
  }, [active?.id, send.mutate]);
  const firstName = useMemo(() => {
    const name = String(account.data?.user_metadata?.["full_name"] ?? "").trim();
    return name.split(/\s+/)[0] || "there";
  }, [account.data]);
  if (businessesLoading || account.isLoading) return <main className="grid min-h-screen place-items-center text-sm text-muted-foreground">Loading your Kaliza workspace…</main>;
  if (businessesError) return <main className="mx-auto max-w-xl p-8"><h1 className="text-xl font-semibold">Your businesses could not be loaded</h1><p className="mt-2 text-sm text-muted-foreground">{businessesError instanceof Error ? businessesError.message : "Please refresh and try again."}</p></main>;
  if (!businesses.length) return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6">
    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bot /></div>
    <p className="text-sm font-semibold text-primary">Your growth partner</p>
    <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight">Let's start with your business.</h1>
    <p className="mt-3 text-sm leading-6 text-muted-foreground">Create your business workspace first. After that, tell Kaliza what you want to achieve and it will learn the details through conversation.</p>
    <Button className="mt-6 w-fit" onClick={() => { window.location.assign("/onboarding"); }}>Set up my business</Button>
    <button className="mt-5 w-fit text-sm text-muted-foreground underline" onClick={signOut}>Sign out</button>
  </main>;
  return <div className="min-h-dvh bg-background text-foreground lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
    <aside className="hidden h-dvh flex-col border-r border-border bg-card/70 p-4 lg:flex">
      <Link to="/" className="mb-8 px-2 text-xl font-bold tracking-tight">kaliza<span className="text-primary">.</span></Link>
      <button onClick={newConversation} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm font-medium hover:bg-muted"><MessageSquarePlus size={17}/> New conversation</button>
      <div className="mt-7 flex-1 overflow-y-auto">
        <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Recent conversations</p>
        <div className="mt-2 space-y-1">
          {(conversations.data ?? []).map((item) => <button key={item.id} onClick={() => chooseConversation(item.id)} className={"w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted " + (conversationId === item.id ? "bg-muted font-medium" : "")}><span className="block truncate">{item.title || "New conversation"}</span></button>)}
          {!conversations.data?.length && <p className="px-3 py-2 text-xs text-muted-foreground">Your conversations will appear here.</p>}
        </div>
      </div>
      <div className="border-t border-border pt-3">
        <div className="relative">
          <button onClick={() => setBusinessMenuOpen((v) => !v)} className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-muted">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-sm font-semibold text-primary">{active?.name.charAt(0).toUpperCase()}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{active?.name}</span><span className="block text-xs text-muted-foreground">Business workspace</span></span><ChevronDown size={16}/>
          </button>
          {businessMenuOpen && <div className="absolute bottom-12 left-0 z-20 w-full rounded-xl border border-border bg-popover p-1 shadow-lg">{businesses.map((business) => <button key={business.id} onClick={() => {setActiveBusiness(business.id);setBusinessMenuOpen(false);}} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted">{business.name}</button>)}<button onClick={() => {window.location.assign("/onboarding");}} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-primary hover:bg-muted"><Plus size={14} className="mr-2 inline"/>Add business</button></div>}
        </div>
        <nav className="mt-2 space-y-1">
          <Link to="/wallet" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><Wallet size={16}/> Advertising funds</Link><Link to="/billing" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><Wallet size={16}/> Plan & AI billing</Link><Link to="/notifications" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><Bell size={16}/> Notifications</Link><Link to="/settings" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><Settings size={16}/> Settings</Link>
          {adminAccess.data && <Link to="/admin" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><ShieldCheck size={16}/> Admin console</Link>}
          <button onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><LogOut size={16}/> Sign out</button>
        </nav>
      </div>
    </aside>
    <main className="flex min-h-dvh min-w-0 flex-col">
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-border px-4 sm:px-7">
        <div className="flex items-center gap-3">
          <button className="rounded-lg p-2 hover:bg-muted lg:hidden" onClick={() => setMenuOpen((v) => !v)} aria-label="Open navigation"><Menu size={19}/></button>
          <div><p className="text-sm font-semibold">{active?.name}</p><p className="text-xs text-muted-foreground">Your AI growth partner</p></div>
        </div>
        <div className="flex items-center gap-2"><span className="hidden text-sm text-muted-foreground sm:inline">Good to see you, {firstName}</span><button onClick={signOut} className="rounded-lg p-2 text-muted-foreground hover:bg-muted" aria-label="Sign out"><LogOut size={17}/></button></div>
      </header>
      {menuOpen && <div className="border-b border-border bg-card p-3 lg:hidden"><button onClick={newConversation} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-muted"><MessageSquarePlus size={16}/> New conversation</button>{(conversations.data ?? []).slice(0,8).map((item)=><button key={item.id} onClick={()=>chooseConversation(item.id)} className="block w-full truncate rounded-lg px-3 py-2 text-left text-sm hover:bg-muted">{item.title || "New conversation"}</button>)}<div className="mt-2 border-t border-border pt-2"><Link to="/wallet" className="block px-3 py-2 text-sm">Advertising funds</Link><Link to="/billing" className="block px-3 py-2 text-sm">Plan & AI billing</Link><Link to="/notifications" className="block px-3 py-2 text-sm">Notifications</Link><Link to="/settings" className="block px-3 py-2 text-sm">Settings</Link>{adminAccess.data && <Link to="/admin" className="block px-3 py-2 text-sm">Admin console</Link>}</div></div>}
      <section className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 pb-5 pt-8 sm:px-8">
        <div className="mb-8">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bot size={22}/></div>
          <p className="text-sm font-medium text-primary">Kaliza · Growth partner</p>
          <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight sm:text-4xl">{messages.length ? "Let's keep growing." : "What would you like to grow?"}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">Tell me what you're working toward. I'll use your business context and verified account data to plan the next step, and ask before taking consequential action.</p>
        </div>
        <div className="flex-1 space-y-5 pb-6">
          {artifacts.data?.length ? <div className="mb-5 rounded-xl border border-border/70 p-3">
            <p className="mb-2 text-xs font-semibold text-muted-foreground">Business documents</p>
            <div className="space-y-2">{artifacts.data.slice(0,4).map((file) => <div key={file.id} className="flex items-center justify-between gap-3 text-xs">
              <span className="min-w-0 truncate">{file.file_name}</span>
              <span className="shrink-0 text-muted-foreground">{file.processing_status === "completed" ? "Ready" : file.processing_status === "failed" ? "Needs retry" : "Processing"}</span>
              {file.processing_status === "failed" && <button type="button" onClick={() => retryArtifact.mutate(file.id)} disabled={retryArtifact.isPending} className="shrink-0 underline">Retry</button>}
            </div>)}</div>
          </div> : null}
          {messages.map((message,index)=><article key={index} className={message.role==="user"?"ml-auto max-w-[88%] rounded-2xl bg-muted px-4 py-3 text-sm leading-6":"max-w-[92%] py-2 text-sm leading-7"}><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{message.role==="user"?"You":"Kaliza"}</p><p className="whitespace-pre-wrap break-words">{message.content}</p></article>)}
          {pendingTaskId && <div className="flex items-center gap-3 py-3 text-sm text-muted-foreground"><span className="h-2 w-2 animate-pulse rounded-full bg-primary"/>{task.data?.status==="running"?"Kaliza is working on your request…":"Kaliza is preparing your response…"}</div>}
          {notice && <p role="status" className="rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">{notice}</p>}
          {!messages.length && <div className="grid gap-2 sm:grid-cols-2">{starters.map((item)=><button key={item} onClick={()=>send.mutate(item)} disabled={send.isPending||!!pendingTaskId} className="rounded-2xl border border-border bg-card p-4 text-left text-sm leading-6 transition hover:border-primary/40 hover:bg-muted disabled:opacity-50">{item}</button>)}</div>}
          <div ref={endRef}/>
        </div>
        <form onSubmit={submit} className="sticky bottom-0 rounded-2xl border border-border bg-card p-2 shadow-lg">
          <input ref={fileInputRef} type="file" className="hidden" accept=".pdf,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp" onChange={(e) => void uploadDocument(e.target.files?.[0] ?? null)} />
          <textarea ref={composerRef} value={draft} onChange={(e)=>setDraft(e.target.value)} onKeyDown={(e)=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();const value=draft.trim();if(value&&!send.isPending&&!pendingTaskId){setDraft("");send.mutate(value);}}}} rows={2} placeholder={"Message Kaliza about "+active?.name+"…"} className="max-h-40 min-h-14 w-full resize-y bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground"/>
          <div className="flex items-center justify-between px-2 pb-1"><div className="flex min-w-0 items-center gap-2"><button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading || !artifactConfig.data} className="rounded-lg p-2 text-muted-foreground hover:bg-muted disabled:opacity-50" aria-label="Attach business document">{uploading ? <LoaderCircle size={16} className="animate-spin"/> : <Paperclip size={16}/>}</button><p className="truncate text-[11px] text-muted-foreground">{attachmentNotice || "Enter to send · Shift + Enter for a new line"}</p></div><Button size="icon" type="submit" disabled={!draft.trim()||send.isPending||!!pendingTaskId} aria-label="Send message"><ArrowUp size={17}/></Button></div>
        </form>
        <p className="pt-3 text-center text-[10px] text-muted-foreground">Review campaign details and advertising budgets before authorizing actions.</p>
      </section>
    </main>
  </div>;
}
