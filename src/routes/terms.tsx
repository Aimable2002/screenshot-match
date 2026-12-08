import { createFileRoute } from "@tanstack/react-router";
import { Terms, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/terms")({
  head: () =>
    pageHead(
      "Terms and conditions",
      "Prototype terms and conditions for the Kaliza AI Growth Platform.",
    ),
  component: Terms,
});
