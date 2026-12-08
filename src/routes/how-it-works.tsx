import { createFileRoute } from "@tanstack/react-router";
import { HowItWorks, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/how-it-works")({
  head: () =>
    pageHead(
      "How it works",
      "See how Kaliza turns your goals into understanding, strategy, approved action and learning.",
    ),
  component: HowItWorks,
});
