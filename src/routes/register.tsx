import { createFileRoute } from "@tanstack/react-router";
import { Register, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/register")({
  head: () =>
    pageHead("Create account", "Create your Kaliza account and meet your AI growth partner."),
  component: Register,
});
