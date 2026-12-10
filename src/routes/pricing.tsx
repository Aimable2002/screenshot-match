import { createFileRoute } from "@tanstack/react-router";
import { Pricing, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/pricing")({
  head: () => pageHead("Pricing", "Choose a Kaliza plan for business intelligence, research and available execution capabilities."),
  component: Pricing,
});
