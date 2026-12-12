import { createFileRoute } from "@tanstack/react-router";
import { handleZernioWebhook } from "@/lib/zernio-webhooks.server";

export const Route = createFileRoute("/api/webhooks/zernio")({
  server: {
    handlers: {
      POST: async ({ request }) => handleZernioWebhook(request),
    },
  },
});
