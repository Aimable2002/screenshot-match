import { createFileRoute, redirect } from "@tanstack/react-router";
import { ProductionWorkspace } from "@/features/agent/production-workspace";
import { supabase } from "@/lib/supabase";
export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Growth workspace — Kaliza" },
    { name: "description", content: "Your conversational Kaliza business growth workspace." },
    { property: "og:title", content: "Growth workspace — Kaliza" },
    { property: "og:description", content: "Your conversational Kaliza business growth workspace." },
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
