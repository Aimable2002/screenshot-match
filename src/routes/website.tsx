import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/features/public/public";
import { Landing } from "@/features/public/landing";
import { creativeUrl } from "@/features/agent/brand";
export const Route = createFileRoute("/website")({
  head: () =>
    ({ ...pageHead(
      "Business Intelligence for Growth",
      "Connect your business context with market research and shared intelligence to discover opportunities and make better-informed decisions.",
    ), meta: [
      ...pageHead("AI Growth Platform", "Tell Kaliza what you want to achieve, then decide and grow with an intelligent growth partner.").meta,
      { property: "og:image", content: creativeUrl },
      { name: "twitter:image", content: creativeUrl },
    ] }),
  component: Landing,
});
