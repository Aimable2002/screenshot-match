import { createFileRoute, redirect } from "@tanstack/react-router";
import { ProductionWorkspace } from "@/features/agent/production-workspace";
import { supabase } from "@/lib/supabase";
export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
  },
  component: ProductionWorkspace,
});
