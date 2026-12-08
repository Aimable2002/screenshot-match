import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  AudioLines,
  Bell,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Coffee,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Leaf,
  LogOut,
  Menu,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Sparkles,
  Target,
  ThumbsUp,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Brand, Mascot, mascotUrl } from "./brand";
import {
  mockAgentService,
  newId,
  draftSteps,
  emptyDraft,
  nextDraftStep,
  validateDraftAnswer,
  approvePrototypeCampaign,
} from "./service";
import type { CampaignDraft, Conversation, Message } from "./models";
import { mockProfileService } from "./profile";
import { ContextualResponse } from "./responses";
import { VoicePanel } from "./voice";
import { useFinance, financeActions } from "@/features/finance/store";
import { balances, currency } from "@/features/finance/model";
const starters = [
  {
    title: "Find my next growth opportunity",
    description: "Discover what could move your business forward.",
    icon: Sparkles,
    tone: "icon-green",
    prompt: "Find my next growth opportunity",
  },
  {
    title: "Create a campaign",
    description: "Turn a good idea into your next great campaign.",
    icon: Target,
    tone: "icon-blue",
    prompt: "Create an advertisement",
  },
  {
    title: "See how we’re performing",
    description: "Make sense of your results. Know what’s working.",
    icon: TrendingUp,
    tone: "icon-amber",
    prompt: "How are our ads performing?",
  },
  {
    title: "Let’s think bigger",
    description: "Explore ideas, set goals, and build a growth strategy.",
    icon: Leaf,
    tone: "icon-neutral",
    prompt: "Help me develop a growth strategy",
  },
];
type Modal =
  "search" | "settings" | "business" | "notifications" | "knowledge" | "attachment" | null;
export function Workspace() {
  const [history, setHistory] = useState<Conversation[]>(mockAgentService.getConversations);
  const [current, setCurrent] = useState<Conversation>({
    id: newId(),
    title: "New conversation",
    group: "Today",
    messages: [],
  });
  const [businessId, setBusinessId] = useState("bloom");
  const finance = useFinance();
  const campaigns = finance.campaigns;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastInput, setLastInput] = useState("");
  const [draft, setDraft] = useState<CampaignDraft>(emptyDraft);
  const [createMessageId, setCreateMessageId] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  const [search, setSearch] = useState("");
  const [voice, setVoice] = useState(false);
  const [toast, setToast] = useState("");
  const [name, setName] = useState(() => mockProfileService.get().name);
  const [email, setEmail] = useState(() => mockProfileService.get().email);
  const [notifications, setNotifications] = useState(true);
  const [liked, setLiked] = useState<string[]>([]);
  const [attached, setAttached] = useState("");
  const [unread, setUnread] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const business = mockAgentService.getBusinesses().find((b) => b.id === businessId);
  const requestVersion = useRef(0);
  useEffect(() => {
    if (current.messages.length)
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    else scrollRef.current?.scrollTo({ top: 0 });
  }, [current.messages, busy]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (current.messages.length)
      setHistory((previous) => [
        { ...current, draft, createMessageId, approved },
        ...previous.filter((c) => c.id !== current.id),
      ]);
  }, [current, draft, createMessageId, approved]);
  const append = (messages: Message[]) =>
    setCurrent((c) => ({
      ...c,
      title: c.messages.length
        ? c.title
        : (messages.find((m) => m.role === "user")?.text.slice(0, 32) ?? c.title),
      messages: [...c.messages, ...messages],
    }));
  const reset = () => {
    requestVersion.current += 1;
    setBusy(false);
    setCurrent({ id: newId(), title: "New conversation", group: "Today", messages: [] });
    setDraft(emptyDraft());
    setCreateMessageId(null);
    setApproved(false);
    setError("");
    setInput("");
    setDrawer(false);
  };
  const openConversation = (c: Conversation) => {
    requestVersion.current += 1;
    setBusy(false);
    setCurrent(c);
    setDraft(c.draft ?? emptyDraft());
    setCreateMessageId(c.createMessageId ?? null);
    setApproved(c.approved ?? false);
    setError("");
    setDrawer(false);
    setModal(null);
  };
  const answerDraft = (text: string) => {
    const step = nextDraftStep(draft);
    if (!step || approved) return;
    const validation = validateDraftAnswer(step.key, text);
    if (validation) {
      setError(validation);
      return;
    }
    const updated = { ...draft, [step.key]: text.trim() };
    setDraft(updated);
    setError("");
    setInput("");
    const next = nextDraftStep(updated);
    const id = newId();
    setCreateMessageId(id);
    append([
      { id: newId(), role: "user", text },
      {
        id,
        role: "agent",
        text: next
          ? next.question
          : "Everything is in place. Here’s your complete proposal, including creative, audience and budget. Review the details before approving.",
        kind: "create",
      },
    ]);
  };
  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    if (createMessageId && nextDraftStep(draft) && !approved) {
      answerDraft(text);
      return;
    }
    setInput("");
    setError("");
    setLastInput(text);
    setBusy(true);
    append([
      { id: newId(), role: "user", text: attached ? `${text}\nAttached: ${attached}` : text },
    ]);
    setAttached("");
    const version = ++requestVersion.current;
    try {
      const reply = await mockAgentService.reply(text, businessId);
      if (version !== requestVersion.current) return;
      const id = newId();
      if (reply.kind === "create") {
        setDraft(emptyDraft());
        setCreateMessageId(id);
        setApproved(false);
      }
      append([{ id, role: "agent", ...reply }]);
    } catch (e) {
      if (version === requestVersion.current)
        setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  };
  const action = (text: string) => {
    if (createMessageId && nextDraftStep(draft)) {
      setCreateMessageId(null);
      setDraft(emptyDraft());
      setToast("Campaign draft set aside. Start a new proposal whenever you’re ready.");
    }
    void sendDirect(text);
  };
  const sendDirect = async (text: string) => {
    if (busy) return;
    setInput("");
    setError("");
    setLastInput(text);
    setBusy(true);
    append([{ id: newId(), role: "user", text }]);
    const version = ++requestVersion.current;
    try {
      const reply = await mockAgentService.reply(text, businessId);
      if (version !== requestVersion.current) return;
      const id = newId();
      if (reply.kind === "create") {
        setDraft(emptyDraft());
        setCreateMessageId(id);
        setApproved(false);
      }
      append([{ id, role: "agent", ...reply }]);
    } catch (e) {
      if (version === requestVersion.current)
        setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  };
  const approve = () => {
    const result = approvePrototypeCampaign(draft);
    if (result.approved) {
      setApproved(true);
      append([{ id: newId(), role: "agent", text: result.message }]);
    }
  };
  const experiment = (id: string) =>
    append([
      { id: newId(), role: "user", text: "Plan an experiment for this opportunity." },
      {
        id: newId(),
        role: "agent",
        text: "Here is a focused plan we can learn from before scaling.",
        kind: "experiment",
        detail: id,
      },
    ]);
  return (
    <div className="app-shell">
      {drawer && <div className="drawer-shade" onClick={() => setDrawer(false)} />}
      {(!collapsed || drawer) && (
        <aside className={`sidebar ${drawer ? "open" : ""}`} aria-label="Main navigation">
          <div className="flex items-center justify-between">
            <Brand />
            <Button
              className="mobile-only"
              size="icon"
              variant="ghost"
              aria-label="Close navigation"
              onClick={() => setDrawer(false)}
            >
              <X />
            </Button>
          </div>
          <div className="brand-caption">Your AI Growth Partner</div>
          <Button className="side-new" onClick={reset}>
            <Plus size={16} />
            New conversation
          </Button>
          <Button variant="ghost" className="side-item" onClick={() => setModal("search")}>
            <Search />
            Search conversations
          </Button>
          <div className="history">
            {["Today", "Yesterday", "Previous 7 days"].map((group) => (
              <div key={group}>
                <div className="side-label">{group}</div>
                {history
                  .filter((c) => c.group === group)
                  .map((c) => (
                    <Button
                      key={c.id}
                      variant="ghost"
                      className={`side-item ${c.id === current.id ? "active" : ""}`}
                      onClick={() => openConversation(c)}
                    >
                      <span>{c.title}</span>
                    </Button>
                  ))}
              </div>
            ))}
          </div>
          <div className="side-bottom">
            <div className="business-switch">
              <Button
                variant="ghost"
                className="w-full h-auto justify-start px-1 py-1"
                onClick={() => setModal("business")}
              >
                <span className="business-icon">
                  <Coffee size={16} />
                </span>
                <span className="text-left">
                  <strong className="block text-[13px] font-semibold">{business?.name}</strong>
                  <span className="block text-xs text-muted-foreground mt-0.5">
                    Your business workspace
                  </span>
                </span>
                <ChevronsUpDown className="ml-auto text-muted-foreground" />
              </Button>
            </div>
            <Button
              variant="ghost"
              className="side-item"
              onClick={() => {
                setDrawer(false);
                action("Show my wallet and budget");
              }}
            >
              <Wallet />
              Wallet
              <span className="ml-auto text-xs tabular-nums">
                {currency(balances(finance).balance)}
              </span>
            </Button>
            <Button variant="ghost" className="side-item" asChild>
              <Link to="/billing">
                <Wallet />
                Billing & payments
              </Link>
            </Button>
            <Button variant="ghost" className="side-item" onClick={() => setModal("settings")}>
              <Settings />
              Settings
            </Button>
            <Button variant="ghost" className="side-item" asChild>
              <Link to="/website">
                <Globe />
                Kaliza website
                <ExternalLink className="ml-auto" />
              </Link>
            </Button>
            <div className="side-profile">
              <span className="profile-avatar">
                {name
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .slice(0, 2)}
              </span>
              <Button
                variant="ghost"
                className="h-auto p-0 justify-start flex-1 text-left"
                onClick={() => setModal("settings")}
              >
                <span>
                  <strong className="block text-[13px]">{name}</strong>
                  <span className="block text-xs text-muted-foreground mt-0.5">
                    {finance.plan} plan <span className="text-primary">✦</span>
                  </span>
                </span>
                <ChevronDown size={12} className="ml-auto" />
              </Button>
            </div>
          </div>
        </aside>
      )}
      <main className="workspace" data-empty={current.messages.length === 0 || undefined}>
        <header className="workspace-header">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="mobile-only"
              aria-label="Open navigation"
              onClick={() => setDrawer(true)}
            >
              <Menu />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="desktop-only"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setCollapsed(!collapsed)}
            >
              <PanelLeftClose />
            </Button>
            <span className="agent-indicator">
              {current.messages.length ? (
                <span className="truncate font-semibold">{current.title}</span>
              ) : (
                <>
                  <span className="dot" />
                  <span className="font-semibold">Kaliza</span>
                  <span className="text-muted-foreground desktop-only">Growth agent</span>
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="demo-badge desktop-only">PROTOTYPE</span>
            <Button
              size="icon"
              variant="ghost"
              title="Notifications"
              aria-label="Notifications"
              className="relative"
              onClick={() => {
                setModal("notifications");
                setUnread(false);
              }}
            >
              <Bell />
              {unread && (
                <span className="absolute top-2 right-2 h-1 w-1 rounded-full bg-success" />
              )}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              title="Business knowledge"
              aria-label="Business knowledge"
              onClick={() => setModal("knowledge")}
            >
              <MoreHorizontal />
            </Button>
          </div>
        </header>
        <div className="workspace-body" ref={scrollRef}>
          {current.messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-intro">
                <Mascot />
                <h1>What’s next for {business?.name ?? "your business"}?</h1>
                <p className="welcome-sub">
                  Share a goal or ask a question. I’ll handle the thinking with you.
                </p>
              </div>
            </div>
          ) : (
            <div className="messages">
              {current.messages.map((m) => (
                <article
                  className={`message ${m.role === "user" ? "user-message" : ""}`}
                  key={m.id}
                >
                  {m.role === "user" ? (
                    <div className="user-bubble">{m.text}</div>
                  ) : (
                    <div className="w-full">
                      <div className="agent-message-head">
                        <img src={mascotUrl} alt="" />
                        <span>Kaliza</span>
                        <time>Just now</time>
                      </div>
                      <p className="agent-text">{m.text}</p>
                      <ContextualResponse
                        message={m}
                        campaigns={campaigns}
                        draft={draft}
                        createMessageId={createMessageId}
                        approved={approved}
                        onPause={(id) => {
                          financeActions.toggleCampaign(id);
                          setToast("Sample campaign status updated. No real campaign was changed.");
                        }}
                        onAsk={action}
                        onExperiment={experiment}
                        onAnswer={answerDraft}
                        onApprove={approve}
                        onEdit={() => {
                          setDraft(emptyDraft());
                          setApproved(false);
                          const id = newId();
                          setCreateMessageId(id);
                          append([
                            {
                              id,
                              role: "agent",
                              text: draftSteps[0]?.question ?? "What is your objective?",
                              kind: "create",
                            },
                          ]);
                        }}
                      />
                      <div className="message-actions">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="message-action"
                          title="Copy response"
                          aria-label="Copy response"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(m.text)
                              .then(() => setToast("Response copied."))
                              .catch(() => setToast("Copy is unavailable in this browser."));
                          }}
                        >
                          <Copy />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className={`message-action ${liked.includes(m.id) ? "text-primary" : ""}`}
                          title="Helpful response"
                          aria-label="Helpful response"
                          onClick={() => {
                            setLiked((previous) =>
                              previous.includes(m.id)
                                ? previous.filter((id) => id !== m.id)
                                : [...previous, m.id],
                            );
                            setToast("Thanks for your feedback.");
                          }}
                        >
                          <ThumbsUp />
                        </Button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
              {busy && (
                <div className="thinking" role="status" aria-label="Kaliza is working">
                  <div className="agent-message-head">
                    <img src={mascotUrl} alt="" />
                    <span>Kaliza</span>
                    <div className="typing">
                      <i />
                      <i />
                      <i />
                    </div>
                  </div>
                  <ol className="thinking-steps">
                    <li className="done">
                      <Check size={12} /> Reading {business?.name ?? "business"} context
                    </li>
                    <li>
                      <span className="spinner" /> Reviewing sample data
                    </li>
                  </ol>
                </div>
              )}
              {error && (
                <div className="notice">
                  <span>{error}</span>
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => {
                      setError("");
                      void sendDirect(lastInput);
                    }}
                  >
                    Try again
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="composer-region">
          <div className="composer-wrap">
            <div className="quick-bar">
              {[
                { name: "Campaigns", icon: Target, prompt: "Show my campaigns" },
                { name: "Performance", icon: TrendingUp, prompt: "How are my ads performing?" },
                { name: "Opportunities", icon: Sparkles, prompt: "Show growth opportunities" },
                { name: "Budget", icon: Wallet, prompt: "Show my wallet and budget" },
              ].map((q) => (
                <Button
                  variant="ghost"
                  className="quick-action"
                  key={q.name}
                  onClick={() => action(q.prompt)}
                  disabled={busy}
                >
                  <q.icon />
                  {q.name}
                </Button>
              ))}
            </div>
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
            >
              <textarea
                aria-label="Message Kaliza"
                placeholder={
                  createMessageId && nextDraftStep(draft)
                    ? "Choose an option above, or add your own answer…"
                    : "Tell Kaliza what you want to achieve…"
                }
                value={input}
                rows={1}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
              />
              {attached && (
                <div className="text-[10px] text-primary mb-2 flex items-center gap-2">
                  <FileText size={12} />
                  {attached}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-5 w-5"
                    aria-label="Remove attachment"
                    onClick={() => setAttached("")}
                  >
                    <X />
                  </Button>
                </div>
              )}
              <div className="composer-tools">
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground"
                    title="Attach business context"
                    aria-label="Attach business context"
                    type="button"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Plus />
                  </Button>
                  <input
                    type="file"
                    ref={fileRef}
                    className="hidden"
                    accept=".pdf,.txt,.csv,.md,image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        setAttached(file.name);
                        setToast("File attached to the demo. Its contents will not be analyzed.");
                      }
                    }}
                  />
                  <Button
                    variant="ghost"
                    className="voice-button text-muted-foreground"
                    type="button"
                    onClick={() => setVoice(true)}
                  >
                    <AudioLines />
                    Talk to Kaliza
                  </Button>
                </div>
                <Button
                  size="icon"
                  className="send-button"
                  aria-label="Send message"
                  type="submit"
                  disabled={!input.trim() || busy}
                >
                  <ArrowUp />
                </Button>
              </div>
            </form>
            {current.messages.length === 0 && (
              <div className="welcome-extras">
                <div className="starter-grid">
                  {starters.map((s) => (
                    <Button
                      key={s.title}
                      variant="ghost"
                      className="starter-card"
                      onClick={() => action(s.prompt)}
                    >
                      <span className={`starter-icon ${s.tone}`}>
                        <s.icon size={15} />
                      </span>
                      <span className="starter-text">
                        <strong>{s.title}</strong>
                        <span>{s.description}</span>
                      </span>
                      <ArrowUpRight size={14} className="starter-arrow" />
                    </Button>
                  ))}
                </div>
                <div className="momentum">
                  <span className="momentum-icon">
                    <TrendingUp size={15} />
                  </span>
                  <p>
                    <strong>Worth noticing:</strong> your morning coffee campaign is reaching more
                    people this week.
                  </p>
                  <Button
                    variant="link"
                    className="momentum-link"
                    onClick={() => action("How is my morning coffee campaign performing?")}
                  >
                    Take a look <ArrowRight size={12} />
                  </Button>
                </div>
                <div className="context-label">
                  <Check size={12} className="text-success" />
                  Business context ready · sample data
                </div>
              </div>
            )}
            <p className="composer-footnote">
              Kaliza proposes, you decide. Prototype with sample data — nothing launches or charges.
            </p>
          </div>
        </div>
      </main>
      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-foreground text-primary-foreground text-[11px] px-4 py-3 rounded-md shadow-sm max-w-[90%]"
        >
          {toast}
        </div>
      )}
      {voice && (
        <VoicePanel
          onInterrupt={() =>
            setCurrent((c) => {
              const messages = [...c.messages];
              const last = messages.at(-1);
              if (last?.role === "agent")
                messages[messages.length - 1] = {
                  ...last,
                  text: "Let’s focus on nearby weekday customers… [Interrupted — response cancelled]",
                };
              return { ...c, messages };
            })
          }
          onClose={() => setVoice(false)}
          onMessage={(user, reply) =>
            append([
              { id: newId(), role: "user", text: `[Voice preview] ${user}` },
              { id: newId(), role: "agent", text: reply },
            ])
          }
        />
      )}{" "}
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <section
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label={
              modal === "settings"
                ? "Settings"
                : modal === "search"
                  ? "Search conversations"
                  : modal === "business"
                    ? "Switch business"
                    : modal === "notifications"
                      ? "Notifications"
                      : "Business knowledge"
            }
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-heading">
              <h2>
                {modal === "settings"
                  ? "Make yourself at home."
                  : modal === "search"
                    ? "Find a conversation"
                    : modal === "business"
                      ? "Your businesses"
                      : modal === "notifications"
                        ? "A little update"
                        : "What Kaliza knows"}
              </h2>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close dialog"
                onClick={() => setModal(null)}
              >
                <X />
              </Button>
            </div>
            {modal === "search" && (
              <>
                <input
                  className="field"
                  autoFocus
                  placeholder="Search your conversations…"
                  aria-label="Search conversation history"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="search-results">
                  {history
                    .filter((c) =>
                      `${c.title} ${c.messages.map((m) => m.text).join(" ")}`
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .map((c) => (
                      <Button
                        key={c.id}
                        variant="ghost"
                        className="justify-start"
                        onClick={() => openConversation(c)}
                      >
                        <MessageSquare />
                        {c.title}
                      </Button>
                    ))}
                  {!history.some((c) =>
                    `${c.title} ${c.messages.map((m) => m.text).join(" ")}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  ) && (
                    <p className="response-meta py-5">
                      No conversations found. Try another search.
                    </p>
                  )}
                </div>
              </>
            )}
            {modal === "business" && (
              <>
                {mockAgentService.getBusinesses().map((b) => (
                  <Button
                    key={b.id}
                    variant="outline"
                    className="w-full h-auto py-4 mb-3 justify-start"
                    onClick={() => {
                      setBusinessId(b.id);
                      reset();
                      setModal(null);
                      setToast(`Now working with ${b.name}.`);
                    }}
                  >
                    <span className="business-icon">
                      <Coffee />
                    </span>
                    <span className="text-left flex-1">
                      <strong className="block text-xs">{b.name}</strong>
                      <span className="block text-[10px] text-muted-foreground mt-1">
                        {b.category} · {b.location}
                      </span>
                    </span>
                    {businessId === b.id && <Check />}
                  </Button>
                ))}
                <p className="response-meta">
                  Sample workspaces. Switching starts a fresh conversation.
                </p>
              </>
            )}
            {modal === "settings" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  mockProfileService.update({
                    name,
                    email,
                    businessName: mockProfileService.get().businessName,
                  });
                  setToast("Your sample profile and preferences have been updated.");
                  setModal(null);
                }}
              >
                <div className="form-group">
                  <label className="form-label" htmlFor="profile-name">
                    Display name
                  </label>
                  <input
                    className="field"
                    id="profile-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="profile-email">
                    Email
                  </label>
                  <input
                    className="field"
                    id="profile-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <label className="flex items-center gap-3 text-xs mb-6">
                  <input
                    type="checkbox"
                    checked={notifications}
                    onChange={(e) => setNotifications(e.target.checked)}
                  />
                  Growth updates and notifications
                </label>
                <div className="notice">Changes are for this prototype session only.</div>
                <div className="flex justify-between">
                  <Button type="submit" size="sm">
                    Save preferences
                  </Button>
                  <Button type="button" size="sm" variant="ghost" asChild>
                    <Link to="/login">
                      <LogOut />
                      Sign out
                    </Link>
                  </Button>
                </div>
              </form>
            )}
            {modal === "notifications" && (
              <>
                <div className="response-card">
                  <div className="flex gap-3">
                    <TrendingUp size={18} className="text-success" />
                    <div>
                      <h3 className="text-xs">Your growth report is ready</h3>
                      <p className="opportunity-description">
                        Your sample campaigns generated 1,920 link clicks. Let’s take a look at the
                        results.
                      </p>
                      <Button
                        variant="link"
                        size="sm"
                        className="px-0"
                        onClick={() => {
                          setModal(null);
                          action("Show my performance report");
                        }}
                      >
                        View in conversation <ArrowRight />
                      </Button>
                    </div>
                  </div>
                </div>
                <p className="response-meta">Sample notification · Just now</p>
              </>
            )}
            {modal === "knowledge" && (
              <>
                <div className="flex items-center gap-3 mb-5">
                  <span className="business-icon">
                    <Coffee />
                  </span>
                  <div>
                    <h3>{business?.name}</h3>
                    <p className="response-meta mt-1">{business?.location}</p>
                  </div>
                </div>
                {business?.knowledge.map((k) => (
                  <p className="opportunity-description" key={k}>
                    {k}
                  </p>
                ))}
                <div className="evidence">
                  <strong>Audience</strong>
                  <br />
                  {business?.audience}
                  <br />
                  <br />
                  These are sample business facts. No advertising account is connected.
                </div>
                <Button size="sm" variant="outline" onClick={() => setModal("business")}>
                  Switch business <ChevronsUpDown />
                </Button>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
