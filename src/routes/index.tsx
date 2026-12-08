import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/features/agent/workspace";
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Kaliza — Your AI Growth Partner" },
      {
        name: "description",
        content:
          "Your intelligent growth workspace. Explore opportunities, plan campaigns and understand performance with the Kaliza agent.",
      },
      { property: "og:title", content: "Kaliza — Your AI Growth Partner" },
      {
        property: "og:description",
        content: "A thoughtful AI growth partner for your next business chapter.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Workspace,
});
