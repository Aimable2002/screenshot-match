import { createFileRoute, redirect } from "@tanstack/react-router";
import { ProductionWorkspace } from "@/features/agent/production-workspace";
import { supabase } from "@/lib/supabase";
export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Kaliza — Universal Intelligence Workspace" },
    { name: "description", content: "Explore opportunities, validate ideas, develop projects and make better-informed decisions with Kaliza." },
    { property: "og:title", content: "Intelligence workspace — Kaliza" },
    { property: "og:description", content: "Your conversational Kaliza business intelligence workspace." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ] }),
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
  },
  component: ProductionWorkspace,
});
