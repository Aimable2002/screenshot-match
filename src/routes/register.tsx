import { createFileRoute } from "@tanstack/react-router";
import { Register, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/register")({
  head: () =>
    pageHead("Create account", "Create your Kaliza account to explore ideas, develop projects and work on an existing business."),
  component: Register,
});
