import { createFileRoute } from "@tanstack/react-router";
import { Pricing, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/pricing")({
  head: () => pageHead("Pricing", "Choose a Kaliza growth plan for your business."),
  component: Pricing,
});
