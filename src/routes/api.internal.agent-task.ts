import { createFileRoute } from "@tanstack/react-router";
import processAgentTask from "../server/agent-task-handler";

export const Route = createFileRoute("/api/internal/agent-task")({
  server: {
    handlers: {
      POST: async ({ request }) => processAgentTask(request),
    },
  },
});
