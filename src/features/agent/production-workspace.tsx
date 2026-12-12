import { userFacingErrorMessage } from "@/lib/user-facing-errors";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Bot, LoaderCircle, Mic, Plus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app/app-shell";
import { Mascot, mascotUrl } from "./brand";
import { supabase } from "@/lib/supabase";
import { businessesQuery, useActiveBusiness } from "@/lib/business";
import { getPausedBusinessAgentTask, resumeBusinessAgentTask, runBusinessAgent, transcribeAgentVoiceMessage } from "@/lib/agent.functions";
import { retryBusinessArtifact } from "@/lib/artifacts.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Message = { role: "user" | "assistant"; content: string };
type AgentActionCard =
  | { type: "connect"; title: string; description: string; actionUrl: string; actionLabel: string }
  | { type: "upgrade"; title: string; description: string; actionLabel: string; actionUrl?: string }
  | { type: "topup"; title: string; description: string; actionLabel: string };

function parseAgentMessage(content: string): { text: string; cards: AgentActionCard[] } {
  const cards: AgentActionCard[] = [];
  const text = content.replace(/<!--KALIZA_ACTION_CARD:(\{[\s\S]*?\})-->/g, (_marker, raw: string) => {
    try {
      const value = JSON.parse(raw) as Record<string, unknown>;
      if (
        typeof value["title"] !== "string" ||
        typeof value["description"] !== "string" ||
        typeof value["actionLabel"] !== "string"
      ) return "";
      if (value["type"] === "connect" && typeof value["actionUrl"] === "string") {
        const url = new URL(value["actionUrl"]);
        if (url.protocol === "https:") {
          cards.push({
            type: "connect",
            title: value["title"],
            description: value["description"],
            actionUrl: url.toString(),
            actionLabel: value["actionLabel"],
          });
        }
      } else if (value["type"] === "upgrade") {
        const actionUrl = typeof value["actionUrl"] === "string" && value["actionUrl"].startsWith("/billing?plan=")
          ? value["actionUrl"]
          : undefined;
        cards.push({
          type: "upgrade",
          title: value["title"],
          description: value["description"],
          actionLabel: value["actionLabel"],
          ...(actionUrl ? { actionUrl } : {}),
        });
      } else if (value["type"] === "topup") {
        cards.push({
          type: "topup",
          title: value["title"],
          description: value["description"],
          actionLabel: value["actionLabel"],
        });
      }
    } catch {
      // Ignore malformed or untrusted inline card metadata.
    }
    return "";
  });
  return { text: text.trim(), cards };
}
type ConversationRow = { id: string; title: string; updated_at: string };
const starters = [
  "Build a clear picture of my business and its current position.",
  "Research my market, customers and competitors.",
  "Explore the shared intelligence relevant to my business.",
  "Identify opportunities and explain what evidence supports them.",
];

export function ProductionWorkspace() {
  const qc = useQueryClient();
  const { businesses, active, isLoading: businessesLoading, error: businessesError } = useActiveBusiness();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [attachmentNotice, setAttachmentNotice] = useState("");
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingSecondsRef = useRef(0);
  const [voiceNotice, setVoiceNotice] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recorderChunksRef = useRef<BlobPart[]>([]);
  const recorderTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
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
        setNotice(userFacingErrorMessage(result.message, "The task could not be completed. Please try again."));
        return;
      }
      setNotice("");
      setPendingTaskId(taskId);
      await qc.invalidateQueries({ queryKey: ["kaliza-paused-agent-task", active?.id, conversationId] });
    },
    onError: (error) => setNotice(userFacingErrorMessage(error, "The task could not be resumed.")),
  });
  useEffect(() => {
    setMessages(conversationId ? storedMessages.data ?? [] : []);
  }, [conversationId, storedMessages.data]);
  useEffect(() => {
    if (!active || !conversations.isSuccess || conversationId || newConversationRequested.current) return;
    setConversationId(conversations.data[0]?.id ?? null);
  }, [active?.id, conversations.data, conversations.isSuccess, conversationId]);
  useEffect(() => {
    if (!conversations.isSuccess) return;
    const params = new URLSearchParams(window.location.search);
    const returnedConversationId = params.get("conversationId");
    const connected = params.get("zernio") === "connected";
    if (!returnedConversationId && !connected) return;
    if (returnedConversationId && conversations.data.some((item) => item.id === returnedConversationId)) {
      setConversationId(returnedConversationId);
    }
    if (connected) setNotice("Your social account connection was completed. Continue your request here.");
    params.delete("conversationId");
    params.delete("zernio");
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + (query ? "?" + query : "") + window.location.hash,
    );
  }, [conversations.isSuccess, conversations.data]);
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
        if ("code" in result && result.code === "insufficient_credits") {
          const card = {
            type: "topup",
            title: "Add AI credits to continue",
            description: "Your shared AI credit balance is depleted or has outstanding usage debt. A top-up lets you continue without changing your subscription.",
            actionLabel: "Top up AI credits",
          };
          setMessages((current) => [
            ...current,
            { role: "assistant", content: userFacingErrorMessage(result.message, "Your AI credits are insufficient to continue.") + "\n\n<!--KALIZA_ACTION_CARD:" + JSON.stringify(card) + "-->" },
          ]);
          setNotice("");
        } else {
          setNotice(userFacingErrorMessage(result.message, "The task could not be completed. Please try again."));
        }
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
    onError: (error) => setNotice(userFacingErrorMessage(error, "Your message could not be sent.")),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || send.isPending || pendingTaskId || !active) return;
    setDraft("");
    send.mutate(content);
  };
  const stopVoiceRecording = () => {
    if (recorderTimerRef.current) {
      clearInterval(recorderTimerRef.current);
      recorderTimerRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    setRecording(false);
  };
  const startVoiceRecording = async () => {
    setVoiceNotice("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceNotice("Voice recording is not supported in this browser. Please update your browser or use text input.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      recorderStreamRef.current = stream;
      const candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
      const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      recorderChunksRef.current = [];
      recordingSecondsRef.current = 0;
      setRecordingSeconds(0);
      recorder.ondataavailable = (event) => { if (event.data.size) recorderChunksRef.current.push(event.data); };
      recorder.onerror = () => {
        setVoiceNotice("Recording was interrupted. Please try again.");
        setRecording(false);
        stream.getTracks().forEach((track) => track.stop());
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        recorderStreamRef.current = null;
        recorderRef.current = null;
        const blob = new Blob(recorderChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        recorderChunksRef.current = [];
        if (!blob.size) {
          setVoiceNotice("No audio was captured. Please try recording again.");
          return;
        }
        if (blob.size > 10 * 1024 * 1024) {
          setVoiceNotice("That recording is too large. Please record a shorter voice message.");
          return;
        }
        const format = blob.type.includes("mp4") ? "m4a"
          : blob.type.includes("webm") ? "webm"
          : blob.type.includes("ogg") ? "ogg"
          : blob.type.includes("wav") ? "wav"
          : blob.type.includes("mpeg") ? "mp3"
          : blob.type.includes("aac") ? "aac" : null;
        if (!format) {
          setVoiceNotice("This browser produced an unsupported audio format. Try another browser or type your message.");
          return;
        }
        setTranscribing(true);
        setVoiceNotice("Transcribing your voice message…");
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error("The recording could not be read."));
            reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
            reader.readAsDataURL(blob);
          });
          const { data: session } = await supabase.auth.getSession();
          if (!session.session || !active) throw new Error("Sign in and select a business before sending a voice message.");
          const result = await transcribeAgentVoiceMessage({ data: {
            accessToken: session.session.access_token,
            businessId: active.id,
            requestId: crypto.randomUUID(),
            audioBase64: base64,
            format,
          }});
          if (!result.ok) throw new Error("Voice transcription could not be completed.");
          setDraft((current) => current.trim() ? current.trimEnd() + " " + result.transcript : result.transcript);
          setVoiceNotice("Transcript ready. Review or edit it before sending.");
          composerRef.current?.focus();
        } catch (error) {
          const message = userFacingErrorMessage(error, "Voice transcription failed. Please try again.");
          if (/available AI credits|AI credits could not be reserved|insufficient AI credits/i.test(message)) {
            const card = {
              type: "topup",
              title: "Add AI credits to continue",
              description: "Voice transcription uses your shared AI credit balance. A top-up lets you continue without changing your subscription.",
              actionLabel: "Top up AI credits",
            };
            setMessages((current) => [
              ...current,
              { role: "assistant", content: message + "\n\n<!--KALIZA_ACTION_CARD:" + JSON.stringify(card) + "-->" },
            ]);
            setVoiceNotice("");
          } else {
            setVoiceNotice(message);
          }
        } finally {
          setTranscribing(false);
        }
      };
      recorder.start(250);
      setRecording(true);
      recorderTimerRef.current = setInterval(() => {
        recordingSecondsRef.current += 1;
        setRecordingSeconds(recordingSecondsRef.current);
        if (recordingSecondsRef.current >= 60) stopVoiceRecording();
      }, 1000);
    } catch (error) {
      setVoiceNotice(error instanceof Error && error.name === "NotAllowedError"
        ? "Microphone permission was denied. Allow microphone access in your browser settings."
        : "The microphone could not be started. Check your microphone permission and try again.");
    }
  };
  useEffect(() => () => {
    if (recorderTimerRef.current) clearInterval(recorderTimerRef.current);
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
    if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
  }, []);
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
      setAttachmentNotice(userFacingErrorMessage(error, "The document could not be uploaded."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };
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
  if (!businesses.length) return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6">
    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bot /></div>
    <p className="text-sm font-semibold text-primary">Business intelligence</p>
    <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight">Let's build your business intelligence.</h1>
    <p className="mt-3 text-sm leading-6 text-muted-foreground">Create your business profile first. Kaliza will use it as context for research, shared insights and better-informed decisions.</p>
    <Button className="mt-6 w-fit" onClick={() => { window.location.assign("/onboarding"); }}>Set up my business</Button>
    <button className="mt-5 w-fit text-sm text-muted-foreground underline" onClick={signOut}>Sign out</button>
  </main>;
  const history = <>
    <div className="side-label">Recent conversations</div>
    {(conversations.data ?? []).map((item) => <Button key={item.id} variant="ghost" className={`side-item ${conversationId === item.id ? "active" : ""}`} onClick={() => chooseConversation(item.id)}><span className="truncate">{item.title || "New conversation"}</span></Button>)}
    {!conversations.data?.length && <p className="px-3 py-2 text-xs text-muted-foreground">Your conversations will appear here.</p>}
  </>;
  const busy = send.isPending || !!pendingTaskId || resume.isPending;
  const empty = messages.length === 0;
  return <AppShell sidebarTop={history} onNewConversation={newConversation} empty={empty}
    title={empty ? undefined : <span className="truncate font-semibold">{active?.name}</span>}
    headerActions={<span className="desktop-only text-sm text-muted-foreground">Good to see you, {firstName}</span>}>
    <div className="workspace-body" >
      {empty ? <div className="welcome"><div className="welcome-intro">
        <Mascot />
        <h1>What should we understand about {active?.name ?? "your business"}?</h1>
        <p className="welcome-sub">Explore your business, market, opportunities and decisions. I’ll use available business context and verified data, explain what supports my findings, and ask before consequential action.</p>
      </div></div> : <div className="messages">
        {messages.map((m, index) => {
          const parsed = m.role === "assistant" ? parseAgentMessage(m.content) : { text: m.content, cards: [] as AgentActionCard[] };
          return <article key={index} className={`message ${m.role === "user" ? "user-message" : ""}`}>
            {m.role === "user" ? <div className="user-bubble">{m.content}</div> : <div className="w-full">
              <div className="agent-message-head"><img src={mascotUrl} alt="" /><span>Kaliza</span></div>
              <p className="agent-text whitespace-pre-wrap break-words">{parsed.text}</p>
              {parsed.cards.map((card, cardIndex) => (
                <div key={card.type + "-" + cardIndex} className="mt-3 rounded-xl border border-border bg-card p-4 shadow-sm">
                  <p className="text-sm font-semibold">{card.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{card.description}</p>
                  {card.type === "connect" ? (
                    <Button asChild size="sm" className="mt-3">
                      <a href={card.actionUrl} target="_blank" rel="noreferrer">{card.actionLabel}</a>
                    </Button>
                  ) : (
                    <Button asChild size="sm" className="mt-3">
                      <a href={card.type === "upgrade" ? (card.actionUrl ?? "/billing#subscription-plans") : "/billing#ai-topups"}>{card.actionLabel}</a>
                    </Button>
                  )}
                </div>
              ))}
            </div>}
          </article>;
        })}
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
        {voiceNotice && <div className="voice-status" role="status">{voiceNotice}</div>}
        <div className="composer-tools">
          <div className="flex min-w-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={() => fileInputRef.current?.click()} disabled={uploading || !artifactConfig.data} aria-label="Attach business document" title="Attach business document">{uploading ? <LoaderCircle className="animate-spin" /> : <Plus />}</Button>
            <span className="truncate text-xs text-muted-foreground">{attachmentNotice || (recording ? `Recording · 0:${String(recordingSeconds).padStart(2,"0")} / 1:00` : "Enter to send · Shift + Enter for a new line")}</span>
          </div>
          <div className="flex items-center gap-1">
            {recording
              ? <Button type="button" variant="outline" className="voice-button" onClick={stopVoiceRecording} aria-label="Stop voice recording"><Square className="h-4 w-4" /> Stop</Button>
              : <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" onClick={() => void startVoiceRecording()} disabled={busy || transcribing || !active} aria-label="Record voice message" title="Record voice message">{transcribing ? <LoaderCircle className="animate-spin" /> : <Mic />}</Button>}
            <Button size="icon" className="send-button" type="submit" disabled={!draft.trim() || busy || recording || transcribing} aria-label="Send message"><ArrowUp /></Button>
          </div>
        </div>
      </form>
      {empty && <div className="welcome-extras"><div className="starter-grid">
        {starters.map((s) => <Button key={s} variant="ghost" className="starter-card" onClick={() => send.mutate(s)} disabled={busy}><span className="starter-text"><strong>{s}</strong></span><span className="starter-arrow" aria-hidden="true">→</span></Button>)}
      </div></div>}
      <p className="pt-2 text-center text-xs text-muted-foreground">Kaliza distinguishes available evidence from hypotheses. Review consequential actions before authorizing them.</p>
    </div></div>
  </AppShell>;
}
