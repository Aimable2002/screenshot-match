import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/features/public/public";
import { Landing } from "@/features/public/landing";
import { creativeUrl } from "@/features/agent/brand";
export const Route = createFileRoute("/website")({
  head: () =>
    ({ ...pageHead(
      "Universal Intelligence for Ideas, Projects and Businesses",
      "Explore opportunities, validate ideas, develop projects and make better-informed decisions with one intelligence partner.",
    ), meta: [
      ...pageHead("Universal Intelligence for Ideas, Projects and Businesses", "Explore opportunities, validate ideas, develop projects and make better-informed decisions with one intelligence partner.").meta,
      { property: "og:image", content: creativeUrl },
      { name: "twitter:image", content: creativeUrl },
    ] }),
  component: Landing,
});
