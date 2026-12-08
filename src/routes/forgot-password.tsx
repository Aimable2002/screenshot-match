import { createFileRoute } from "@tanstack/react-router";
import { ForgotPassword, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/forgot-password")({
  head: () => pageHead("Password recovery", "Recover access to your Kaliza account."),
  component: ForgotPassword,
});
