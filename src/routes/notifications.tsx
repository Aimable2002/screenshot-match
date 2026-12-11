import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { ShellPage } from "@/components/app/app-shell";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import { EmptyState, PageHeader, StatusBadge } from "@/components/app/kit";
import { getMyNotifications, markNotificationRead } from "@/lib/notifications.functions";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/notifications")({
  ssr: false,
  beforeLoad: async () => { const { data } = await supabase.auth.getSession(); if (!data.session) throw redirect({ to: "/login" }); },
  head: () => ({
    meta: [
      { title: "Notifications — Kaliza" },
      { property: "og:title", content: "Notifications — Kaliza" },
      { property: "og:description", content: "Business intelligence, campaign, payment, balance and account updates." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "description", content: "Business intelligence, campaign, payment, balance and account updates." },
    ],
  }),
  component: () => <ShellPage title="Notifications"><NotificationsPage /></ShellPage>,
});

function NotificationsPage() {
  const qc = useQueryClient();
  const notifications = useQuery({
    queryKey: ["my-notifications"],
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return getMyNotifications({ data: { accessToken: session.session.access_token } });
    },
    refetchInterval: 60000,
  });
  const markRead = useMutation({
    mutationFn: async (notificationId: string) => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return markNotificationRead({
        data: { accessToken: session.session.access_token, notificationId },
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-notifications"] }),
  });
  const items = notifications.data ?? [];
  const unread = items.filter((item) => !item.read_at && item.channel === "in_app").length;
  return (
    <div className="account-page notifications-page">
      <PageHeader
        title="Notifications"
        description="Business intelligence, campaign, payment, balance and account updates."
        actions={<Link to="/" className="text-sm text-muted-foreground underline underline-offset-4">Back to agent</Link>}
      />
      {unread > 0 && (
        <p className="text-sm text-muted-foreground">
          {unread} unread update{unread === 1 ? "" : "s"}
        </p>
      )}
      {notifications.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading notifications…</p>
      ) : notifications.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Notifications could not be loaded.
        </p>
      ) : items.length ? (
        <div className="divide-y divide-border/70 border-y border-border/70">
          {items.map((item) => (
            <article
              key={item.id}
              className={
                "flex flex-col gap-3 py-5 sm:flex-row sm:items-start sm:justify-between " +
                (!item.read_at && item.channel === "in_app" ? "bg-accent/20 px-3" : "")
              }
            >
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{item.title}</p>
                  <StatusBadge
                    status={
                      item.status === "failed"
                        ? "failed"
                        : item.status === "queued"
                          ? "pending"
                          : "active"
                    }
                  >
                    {item.channel === "sms" ? "SMS" : item.status}
                  </StatusBadge>
                </div>
                <p className="text-sm leading-6 text-muted-foreground">{item.body}</p>
                {item.category === "intelligence" && (
                  <Link to="/" className="inline-flex items-center text-sm font-medium text-foreground underline underline-offset-4">
                    Review with Kaliza
                  </Link>
                )}
                <p className="text-xs text-muted-foreground">
                  {item.category} · {new Date(item.created_at).toLocaleString()}
                </p>
              </div>
              {!item.read_at && item.channel === "in_app" && (
                <button
                  type="button"
                  onClick={() => markRead.mutate(item.id)}
                  disabled={markRead.isPending}
                  className="inline-flex shrink-0 items-center gap-2 self-start text-sm font-medium text-foreground underline underline-offset-4 disabled:opacity-50"
                >
                  <CheckCheck className="h-4 w-4" /> Mark as read
                </button>
              )}
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={Bell}
          title="You're all caught up"
          description="Payment, campaign, balance and withdrawal updates will appear here."
        />
      )}
    </div>
  );
}
