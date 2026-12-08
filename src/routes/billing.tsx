import { createFileRoute } from "@tanstack/react-router";
import { Billing } from "@/features/finance/billing";
import { pageHead } from "@/features/public/public";
export const Route = createFileRoute("/billing")({
  head: () =>
    pageHead(
      "Billing & payments",
      "Manage your Kaliza advertising allocation, subscription, AI allowance and sample payment history.",
    ),
  component: Billing,
});
