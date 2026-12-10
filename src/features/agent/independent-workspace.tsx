import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app/app-shell";
import { Mascot, mascotUrl } from "./brand";
import { supabase } from "@/lib/supabase";
import { getPausedWorkspaceAgentTask, getWorkspaceAgentTaskStatus, resumeBusinessAgentTask, runBusinessAgent, setWorkspaceConversationContext } from "@/lib/agent.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Message = { role: "user" | "assistant"; content: string };
export type IndependentWorkspaceItem = {
  id: string; kind: string; title: string; category: string | null;
  description: string | null; linked_business_id: string | null;
};
const starters = [
  "Help me discover a problem or opportunity worth exploring.",
  "Research a market, industry, customer need or competitor landscape.",
  "Evaluate an idea and identify the assumptions we should validate.",
  "Compare possible directions and recommend evidence-based next steps.",
];

export function IndependentProductionWorkspace({ items, signOut, firstName }: {
  items: IndependentWorkspaceItem[];
  signOut: () => Promise<void>;
  firstName: string;
}) {
  const qc = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(() => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("workspaceConversation"));
  const [selectedItemId, setSelectedItemId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("workspaceItem"));
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const newConversationRequested = useRef(typeof window !== "undefined" && !!new URLSearchParams(window.location.search).get("workspaceItem") && !new URLSearchParams(window.location.search).get("workspaceConversation"));

  const updateWorkspaceUrl = (nextConversationId: string | null, nextWorkspaceItemId: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (nextConversationId) params.set("workspaceConversation", nextConversationId);
    else params.delete("workspaceConversation");
    if (nextWorkspaceItemId) params.set("workspaceItem", nextWorkspaceItemId);
    else params.delete("workspaceItem");
    const query = params.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (query ? "?" + query : ""));
  };
  const conversations = useQuery({
    queryKey: ["kaliza-workspace-conversations"],
    queryFn: async () => {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) return [];
      const { data, error } = await supabase.from("business_conversations")
        .select("id,title,updated_at,workspace_item_id").eq("user_id", user.user.id).is("business_id", null)
        .order("updated_at", { ascending: false }).limit(40);
      if (error) throw new Error("Your conversations could not be loaded.");
      return data ?? [];
    },
  });
  const storedMessages = useQuery({
    queryKey: ["kaliza-workspace-messages", conversationId],
    enabled: !!conversationId,
    queryFn: async () => {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user || !conversationId) return [];
      const { data, error } = await supabase.from("business_messages")
        .select("id,role,content").eq("conversation_id", conversationId).eq("user_id", user.user.id)
        .is("business_id", null).order("created_at", { ascending: true });
      if (error) throw new Error("The conversation could not be loaded.");
      return (data ?? []).map((row) => ({ role: row.role as Message["role"], content: row.content }));
    },
  });
  const task = useQuery({
    queryKey: ["kaliza-workspace-task", pendingTaskId],
    enabled: !!pendingTaskId,
    refetchInterval: 4000,
    queryFn: async () => {
      if (!pendingTaskId) return null;
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again to check task progress.");
      return getWorkspaceAgentTaskStatus({ data: {
        accessToken: session.session.access_token, taskId: pendingTaskId,
      }});
    },
  });
  const latestConversationTask = useQuery({
    queryKey: ["kaliza-workspace-latest-task", conversationId],
    enabled: !!conversationId && !pendingTaskId,
    queryFn: async () => {
      if (!conversationId) return null;
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again to restore task progress.");
      return getWorkspaceAgentTaskStatus({ data: {
        accessToken: session.session.access_token, conversationId,
      }});
    },
  });
  const pausedTask = useQuery({
    queryKey: ["kaliza-workspace-paused-task", conversationId],
    enabled: !!conversationId && !pendingTaskId,
    refetchInterval: 12000,
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session || !conversationId) return null;
      return getPausedWorkspaceAgentTask({ data: { accessToken: session.session.access_token, conversationId } });
    },
  });

  useEffect(() => { setMessages(conversationId ? storedMessages.data ?? [] : []); }, [conversationId, storedMessages.data]);
  useEffect(() => {
    if (!conversationId && conversations.isSuccess && !newConversationRequested.current) {
      const firstConversation = conversations.data[0];
      setConversationId(firstConversation?.id ?? null);
      if (firstConversation?.workspace_item_id) setSelectedItemId(firstConversation.workspace_item_id);
      if (firstConversation) updateWorkspaceUrl(firstConversation.id, firstConversation.workspace_item_id ?? null);
    }
  }, [conversationId, conversations.data, conversations.isSuccess]);
  useEffect(() => {
    const restored = latestConversationTask.data;
    if (pendingTaskId || !restored) return;
    if (restored.status === "queued" || restored.status === "processing") {
      setPendingTaskId(restored.id);
      return;
    }
    if (restored.status === "needs_attention") setNotice("The response is saved, but usage needs administrator reconciliation.");
    if (restored.status === "failed") setNotice(restored.errorCode === "insufficient_credits" ? "Your AI credits are depleted or you have outstanding usage debt. Add AI credits before starting another task." : "Kaliza could not complete that request. You can try again.");
  }, [latestConversationTask.data, pendingTaskId]);
  useEffect(() => {
    const status = task.data?.status;
    if (!status || !pendingTaskId || !["completed", "needs_attention", "failed", "paused"].includes(status)) return;
    setPendingTaskId(null);
    void qc.invalidateQueries({ queryKey: ["kaliza-workspace-messages", conversationId] });
    void qc.invalidateQueries({ queryKey: ["kaliza-workspace-conversations"] });
    void qc.invalidateQueries({ queryKey: ["kaliza-workspace-paused-task", conversationId] });
    if (status === "needs_attention") setNotice("The response is saved, but usage needs administrator reconciliation.");
    if (status === "failed") setNotice(task.data?.errorCode === "insufficient_credits" ? "Your AI credits are depleted or you have outstanding usage debt. Add AI credits before starting another task." : "Kaliza could not complete that request. You can try again.");
    if (status === "paused") setNotice("Kaliza saved its progress. Continue when the provider is available.");
  }, [task.data, pendingTaskId, conversationId, qc]);

  const send = useMutation({
    mutationFn: async (content: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again to message Kaliza.");
      return runBusinessAgent({ data: {
        accessToken: session.session.access_token, requestId: crypto.randomUUID(),
        workspaceItemId: selectedItemId,
        conversationId, messages: [{ role: "user", content }],
      }});
    },
    onMutate: (content) => { setNotice(""); setMessages((current) => [...current, { role: "user", content }]); },
    onSuccess: async (result) => {
      if (!result.ok) {
        if ("conversationId" in result && result.conversationId) { setConversationId(result.conversationId); updateWorkspaceUrl(result.conversationId, selectedItemId); }
        setNotice(result.message); return;
      }
      newConversationRequested.current = false;
      setConversationId(result.conversationId);
      updateWorkspaceUrl(result.conversationId, selectedItemId);
      if ("reply" in result && typeof result.reply === "string")
        setMessages((current) => [...current, { role: "assistant", content: result.reply }]);
      else if ("taskId" in result && typeof result.taskId === "string") setPendingTaskId(result.taskId);
      await qc.invalidateQueries({ queryKey: ["kaliza-workspace-conversations"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Your message could not be sent."),
  });
  const updateContext = useMutation({
    mutationFn: async (workspaceItemId: string | null) => {
      if (!conversationId) return;
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again to update this conversation.");
      return setWorkspaceConversationContext({ data: {
        accessToken: session.session.access_token, conversationId, workspaceItemId,
      }});
    },
    onSuccess: async () => {
      setSelectedItemId(null);
      updateWorkspaceUrl(conversationId, null);
      await qc.invalidateQueries({ queryKey: ["kaliza-workspace-conversations"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "The context could not be cleared."),
  });
  const resume = useMutation({
    mutationFn: async (taskId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again to continue this task.");
      return resumeBusinessAgentTask({ data: { accessToken: session.session.access_token, taskId } });
    },
    onSuccess: (result, taskId) => {
      if (!result.ok) { setNotice(result.message); return; }
      setNotice(""); setPendingTaskId(taskId);
      void qc.invalidateQueries({ queryKey: ["kaliza-workspace-paused-task", conversationId] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "The task could not be resumed."),
  });

  const selectedItem = items.find((item) => item.id === selectedItemId) ?? null;
  const busy = send.isPending || !!pendingTaskId || resume.isPending || updateContext.isPending;
  const empty = messages.length === 0;
  const newConversation = (contextItemId: string | null = selectedItemId) => { newConversationRequested.current = true; setConversationId(null); updateWorkspaceUrl(null, contextItemId); setMessages([]); setPendingTaskId(null); setNotice(""); composerRef.current?.focus(); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || busy) return;
    setDraft(""); send.mutate(content);
  };
  const history = <>
    <div className="side-label">Recent conversations</div>
    {(conversations.data ?? []).map((item) => <Button key={item.id} variant="ghost" className={`side-item ${conversationId === item.id ? "active" : ""}`} onClick={() => { newConversationRequested.current = false; setConversationId(item.id); setSelectedItemId(item.workspace_item_id ?? null); setPendingTaskId(null); updateWorkspaceUrl(item.id, item.workspace_item_id ?? null); setNotice(""); }}>
      <span className="truncate">{item.title || "New conversation"}</span>
    </Button>)}
    {!conversations.data?.length && <p className="px-3 py-2 text-xs text-muted-foreground">Your conversations will appear here.</p>}
    {!!items.length && <><div className="side-label mt-4">Ideas & projects</div>{items.slice(0, 12).map((item) => <button key={item.id} onClick={() => {
      setSelectedItemId(item.id);
      newConversation(item.id);
    }} className={`block w-full rounded-md px-3 py-2 text-left hover:bg-muted ${selectedItemId === item.id ? "bg-muted" : ""}`}>
      <p className="truncate text-xs font-medium">{item.title}</p><p className="text-[11px] capitalize text-muted-foreground">{item.kind}{item.category ? " · " + item.category : ""}</p>
    </button>)}</>}
  </>;
  return <AppShell sidebarTop={history} onNewConversation={newConversation} empty={empty}
    title={empty ? undefined : <span className="truncate font-semibold">Kaliza</span>}
    headerActions={<span className="desktop-only text-sm text-muted-foreground">Good to see you, {firstName}</span>}>
    <div className="workspace-body">
      {selectedItem && <div className="mx-auto mt-3 flex max-w-3xl items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
        <div className="min-w-0"><p className="text-xs text-muted-foreground">Working context · {selectedItem.kind}</p><p className="truncate font-medium">{selectedItem.title}</p></div>
        <button className="shrink-0 text-xs text-muted-foreground underline" onClick={() => { if (conversationId) updateContext.mutate(null); else { setSelectedItemId(null); updateWorkspaceUrl(null, null); } }} disabled={updateContext.isPending}>Clear context</button>
      </div>}
      {empty ? <div className="welcome"><div className="welcome-intro"><Mascot />
        <h1>What should we understand or build?</h1>
        <p className="welcome-sub">Explore a problem, validate an idea, develop a project or research an opportunity. You do not need an existing business to start.</p>
        <div className="mx-auto mt-5 grid w-full max-w-2xl gap-2 text-left sm:grid-cols-2">
          {starters.map((prompt) => <button key={prompt} onClick={() => { setDraft(prompt); composerRef.current?.focus(); }} className="rounded-xl border border-border bg-card p-3 text-sm transition hover:border-primary/50">{prompt}</button>)}
        </div>
      </div></div> : <div className="messages">
        {messages.map((message, index) => <article key={index} className={`message ${message.role === "user" ? "user-message" : ""}`}>
          {message.role === "user" ? <div className="user-bubble">{message.content}</div> : <div className="w-full"><div className="agent-message-head"><img src={mascotUrl} alt="" /><span>Kaliza</span></div><p className="agent-text whitespace-pre-wrap break-words">{message.content}</p></div>}
        </article>)}
        {pendingTaskId && <div className="thinking" role="status"><div className="agent-message-head"><img src={mascotUrl} alt="" /><span>Kaliza</span></div><p className="text-sm text-muted-foreground">{task.data?.status === "processing" ? "Kaliza is working on your request…" : "Kaliza is preparing your response…"}</p></div>}
      </div>}
      {pausedTask.data && !pendingTaskId && <div className="notice mx-auto flex max-w-3xl flex-col gap-2"><p>Kaliza saved this task's progress. Continue from the last safe checkpoint.</p><Button size="sm" variant="outline" disabled={resume.isPending} onClick={() => resume.mutate(pausedTask.data!.id)}>Continue task</Button></div>}
      {notice && <p role="status" className="notice mx-auto max-w-3xl">{notice}</p>}
      <form onSubmit={submit} className="composer mx-auto w-full max-w-3xl">
        <textarea ref={composerRef} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask Kaliza to explore, research or develop something…" rows={2} disabled={busy} className="min-h-14 w-full resize-none bg-transparent px-4 py-3 text-sm outline-none" />
        <div className="flex items-center justify-between border-t border-border px-3 py-2"><span className="text-xs text-muted-foreground">Research and strategy · no business required</span><Button type="submit" size="sm" disabled={!draft.trim() || busy}>{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}<span className="sr-only">Send message</span></Button></div>
      </form>
      <button className="mx-auto mt-3 block text-xs text-muted-foreground underline" onClick={signOut}>Sign out</button>
    </div>
  </AppShell>;
}
