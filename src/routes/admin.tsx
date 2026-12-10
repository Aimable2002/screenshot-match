import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/admin")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
    throw redirect({ to: "/admin/insights" });
  },
  head: () => ({ meta: [{ title: "Admin overview — Kaliza" }] }),
  component: () => null,
});
