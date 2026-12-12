import { createFileRoute } from "@tanstack/react-router";
import maintenance from "../../netlify/functions/kaliza-maintenance.mts";

export const Route = createFileRoute("/api/internal/maintenance")({
  server: {
    handlers: {
      POST: async ({ request }) => maintenance(request),
    },
  },
});
