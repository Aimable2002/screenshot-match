import { createFileRoute } from "@tanstack/react-router";
import { Pricing, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/pricing")({
  head: () => pageHead("Pricing", "Explore Kaliza monthly AI marketing packages with image production, video creation, research and campaign management."),
  component: Pricing,
});
