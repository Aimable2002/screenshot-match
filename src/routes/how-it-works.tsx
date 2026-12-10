import { createFileRoute } from "@tanstack/react-router";
import { HowItWorks, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/how-it-works")({
  head: () =>
    pageHead(
      "How it works",
      "See how Kaliza helps you explore opportunities, validate ideas, develop projects and turn insight into informed action.",
    ),
  component: HowItWorks,
});
