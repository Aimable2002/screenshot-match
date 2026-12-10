import { createFileRoute } from "@tanstack/react-router";
import { HowItWorks, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/how-it-works")({
  head: () =>
    pageHead(
      "How it works",
      "See how Kaliza connects business context, shared intelligence, market research, decisions and real-world learning.",
    ),
  component: HowItWorks,
});
