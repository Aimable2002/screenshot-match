import { createFileRoute } from "@tanstack/react-router";
import { handleFlutterwaveWebhook } from "@/lib/payments.functions";

export const Route = createFileRoute("/api/webhooks/flutterwave")({
  server: {
    handlers: {
      POST: async ({ request }) => handleFlutterwaveWebhook(request),
    },
  },
});
