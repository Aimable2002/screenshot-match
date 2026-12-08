import { requiredEnv } from "../../src/lib/provider-http.server";

export const config = { schedule: "*/5 * * * *" };

export default async function scheduleMaintenance(_request: Request) {
  const appUrl = (process.env["KALIZA_APP_URL"] ?? process.env["URL"] ?? "").replace(/\/+$/, "");
  if (!appUrl)
    throw new Error("KALIZA_APP_URL or Netlify URL is required to invoke the maintenance worker.");
  const response = await fetch(appUrl + "/.netlify/functions/kaliza-maintenance", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-kaliza-worker-secret": requiredEnv("KALIZA_WORKER_SECRET"),
    },
    body: "{}",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status !== 202 && !response.ok)
    throw new Error(
      "The maintenance background worker could not be queued (" + response.status + ").",
    );
}
