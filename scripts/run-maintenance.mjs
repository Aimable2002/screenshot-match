const appUrl = process.env.KALIZA_APP_URL?.replace(/\/+$/, "");
const secret = process.env.KALIZA_WORKER_SECRET;
if (!appUrl) throw new Error("KALIZA_APP_URL is required for the Render maintenance job.");
if (!secret) throw new Error("KALIZA_WORKER_SECRET is required for the Render maintenance job.");
const response = await fetch(appUrl + "/api/internal/maintenance", {
  method: "POST",
  headers: { "x-kaliza-worker-secret": secret, Accept: "application/json" },
  signal: AbortSignal.timeout(14 *  60 * 1000),
});
if (!response.ok) {
  const detail = (await response.text()).slice(0, 1000);
  throw new Error("Kaliza maintenance failed (" + response.status + "): " + detail);
}
process.stdout.write(await response.text());
