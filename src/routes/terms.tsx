import { createFileRoute } from "@tanstack/react-router";
import { Terms, pageHead } from "@/features/public/public";
export const Route = createFileRoute("/terms")({
  head: () =>
    pageHead(
      "Terms and conditions",
      "Terms and conditions for the Kaliza business intelligence platform.",
    ),
  component: Terms,
});
