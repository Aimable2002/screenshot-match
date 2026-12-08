import { createFileRoute } from "@tanstack/react-router";
import { Landing, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/website")({
  head: () =>
    pageHead(
      "AI Growth Platform",
      "Tell Kaliza what you want to achieve, then decide and grow with an intelligent growth partner.",
    ),
  component: Landing,
});
