import { createFileRoute } from "@tanstack/react-router";
import { AdminConsole } from "@/features/admin/console";
import { pageHead } from "@/features/public/public";
export const Route = createFileRoute("/admin")({
  head: () => ({
    ...pageHead(
      "Admin operations console",
      "Kaliza internal prototype for financial oversight, customer support and agent operations.",
    ),
    meta: [
      ...pageHead(
        "Admin operations console",
        "Kaliza internal prototype for financial oversight, customer support and agent operations.",
      ).meta,
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminConsole,
});
