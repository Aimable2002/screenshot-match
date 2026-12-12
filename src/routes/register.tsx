import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/lib/supabase";
import { Register, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/register")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) throw redirect({ to: "/" });
  },
  head: () =>
    pageHead("Create account", "Create your Kaliza account and meet your AI growth partner."),
  component: Register,
});
