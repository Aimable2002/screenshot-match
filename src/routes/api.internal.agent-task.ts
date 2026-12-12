import { createFileRoute } from "@tanstack/react-router";
import processAgentTask from "../../netlify/functions/kaliza-agent-task.mts";

export const Route = createFileRoute("/api/internal/agent-task")({
  server: {
    handlers: {
      POST: async ({ request }) => processAgentTask(request),
    },
  },
});
