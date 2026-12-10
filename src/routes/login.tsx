import { createFileRoute } from "@tanstack/react-router";
import { Login, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/login")({
  head: () => pageHead("Log in", "Log in to your Kaliza intelligence workspace."),
  component: Login,
});
