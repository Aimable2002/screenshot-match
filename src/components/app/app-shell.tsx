import { useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3, Bell, ChevronsUpDown, ExternalLink, Globe, LogOut, Menu, MessageSquare,
  PanelLeftClose, Plus, Receipt, Settings, ShieldCheck, Store, Wallet, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Brand } from "@/features/agent/brand";
import { supabase } from "@/lib/supabase";
import { setActiveBusiness, useActiveBusiness } from "@/lib/business";

/** Shared signed-in navigation: the original Kaliza sidebar, used by the workspace and every account page. */
export function AppShell({
  children,
  title,
  sidebarTop,
  onNewConversation,
  headerActions,
  empty,
}: {
  children: ReactNode;
  title?: ReactNode;
  /** Extra sidebar content shown under "New conversation", e.g. conversation history. */
  sidebarTop?: ReactNode;
  onNewConversation?: () => void;
  headerActions?: ReactNode;
  empty?: boolean;
}) {
  const qc = useQueryClient();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const { businesses, active } = useActiveBusiness();
  const account = useQuery({
    queryKey: ["kaliza-current-user"],
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) throw new Error("Your session has expired.");
      return data.user;
    },
  });
  const adminAccess = useQuery({
    queryKey: ["kaliza-admin-access", account.data?.id],
    enabled: !!account.data,
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("role")
        .eq("user_id", account.data!.id).eq("role", "admin").maybeSingle();
      if (error) return false;
      return !!data;
    },
  });
  const name = String(account.data?.user_metadata?.["full_name"] ?? account.data?.email ?? "Your account").trim();
  const initials = name.split(/[\s@]+/).map((n) => n[0] ?? "").join("").slice(0, 2).toUpperCase();
  const signOut = async () => { await qc.cancelQueries(); qc.clear(); await supabase.auth.signOut(); window.location.assign("/login"); };

  const nav = [
    { to: "/", label: "Growth workspace", icon: MessageSquare },
    { to: "/wallet", label: "Advertising funds", icon: Wallet },
    { to: "/campaign-monitoring", label: "Campaign intelligence", icon: BarChart3 },
    { to: "/billing", label: "Plan & AI billing", icon: Receipt },
    { to: "/notifications", label: "Notifications", icon: Bell },
    { to: "/settings", label: "Settings", icon: Settings },
  ] as const;

  return (
    <div className="app-shell">
      {drawer && <div className="drawer-shade" onClick={() => setDrawer(false)} />}
      {(!collapsed || drawer) && (
        <aside className={`sidebar ${drawer ? "open" : ""}`} aria-label="Main navigation">
          <div className="flex items-center justify-between">
            <Link to="/" aria-label="Kaliza home"><Brand /></Link>
            <Button className="mobile-only" size="icon" variant="ghost" aria-label="Close navigation" onClick={() => setDrawer(false)}>
              <X />
            </Button>
          </div>
          <div className="brand-caption">Your AI Growth Partner</div>
          {onNewConversation ? (
            <Button className="side-new" onClick={() => { onNewConversation(); setDrawer(false); }}>
              <Plus size={16} /> New conversation
            </Button>
          ) : (
            <Button className="side-new" asChild>
              <Link to="/"><Plus size={16} /> New conversation</Link>
            </Button>
          )}
          <div className="history" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) setDrawer(false); }}>
            {sidebarTop}
          </div>
          <div className="side-bottom">
            <div className="business-switch relative">
              <Button variant="ghost" className="w-full h-auto justify-start px-1 py-1" onClick={() => setSwitcher((v) => !v)}>
                <span className="business-icon"><Store size={16} /></span>
                <span className="min-w-0 text-left">
                  <strong className="block truncate text-[13px] font-semibold">{active?.name ?? "No business yet"}</strong>
                  <span className="mt-0.5 block text-xs text-muted-foreground">Your business workspace</span>
                </span>
                <ChevronsUpDown className="ml-auto text-muted-foreground" />
              </Button>
              {switcher && (
                <div className="absolute bottom-full left-0 z-30 mb-1 w-full rounded-xl border border-border bg-popover p-1 shadow-soft">
                  {businesses.map((b) => (
                    <button key={b.id} type="button" onClick={() => { setActiveBusiness(b.id); setSwitcher(false); }}
                      className={`block w-full truncate rounded-lg px-3 py-2 text-left text-sm hover:bg-muted ${b.id === active?.id ? "font-semibold text-primary" : ""}`}>
                      {b.name}
                    </button>
                  ))}
                  <Link to="/onboarding" className="block rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">+ Add a business</Link>
                </div>
              )}
            </div>
            {nav.map(({ to, label, icon: Icon }) => (
              <Button key={to} variant="ghost" className={`side-item ${path === to ? "active" : ""}`} asChild>
                <Link to={to} onClick={() => setDrawer(false)}><Icon />{label}</Link>
              </Button>
            ))}
            {adminAccess.data && (
              <>
                <Button variant="ghost" className={`side-item ${path === "/admin/insights" ? "active" : ""}`} asChild>
                  <Link to="/admin/insights" onClick={() => setDrawer(false)}><BarChart3 />Portfolio intelligence</Link>
                </Button>
                <Button variant="ghost" className={`side-item ${path === "/admin/packages" ? "active" : ""}`} asChild>
                  <Link to="/admin/packages" onClick={() => setDrawer(false)}><Wallet />Packages & pricing</Link>
                </Button>
                <Button variant="ghost" className={`side-item ${path === "/admin/settings" ? "active" : ""}`} asChild>
                  <Link to="/admin/settings" onClick={() => setDrawer(false)}><ShieldCheck />Platform settings</Link>
                </Button>
              </>
            )}
            <Button variant="ghost" className="side-item" asChild>
              <Link to="/website"><Globe />Kaliza website<ExternalLink className="ml-auto" /></Link>
            </Button>
            <div className="side-profile">
              <span className="profile-avatar">{initials || "K"}</span>
              <Link to="/settings" className="min-w-0 flex-1 text-left">
                <strong className="block truncate text-[13px]">{name}</strong>
                <span className="mt-0.5 block text-xs text-muted-foreground">Account settings</span>
              </Link>
              <Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
                <LogOut />
              </Button>
            </div>
          </div>
        </aside>
      )}
      <main className="workspace" data-empty={empty || undefined}>
        <header className="workspace-header">
          <div className="flex min-w-0 items-center gap-3">
            <Button variant="ghost" size="icon" className="mobile-only" aria-label="Open navigation" onClick={() => setDrawer(true)}>
              <Menu />
            </Button>
            <Button variant="ghost" size="icon" className="desktop-only" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed(!collapsed)}>
              <PanelLeftClose />
            </Button>
            <span className="agent-indicator min-w-0">
              {title ?? (<><span className="dot" /><span className="font-semibold">Kaliza</span><span className="desktop-only text-muted-foreground">Growth agent</span></>)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {headerActions}
            <Button size="icon" variant="ghost" aria-label="Notifications" title="Notifications" asChild>
              <Link to="/notifications"><Bell /></Link>
            </Button>
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}

/** Page wrapper for account screens inside the shell. */
export function ShellPage({ title, children }: { title: string; children: ReactNode }) {
  return <AppShell title={<span className="truncate font-semibold">{title}</span>}><div className="workspace-body">{children}</div></AppShell>;
}
