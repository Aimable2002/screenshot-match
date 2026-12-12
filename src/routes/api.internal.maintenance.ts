import { createFileRoute } from "@tanstack/react-router";
import maintenance from "../server/maintenance-handler";

export const Route = createFileRoute("/api/internal/maintenance")({
  server: {
    handlers: {
      POST: async ({ request }) => maintenance(request),
    },
  },
});
