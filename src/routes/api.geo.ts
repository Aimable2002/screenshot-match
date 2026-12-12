import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/geo")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const countryHeader = request.headers.get("cf-ipcountry");
        if (countryHeader && /^[A-Z]{2}$/.test(countryHeader) && countryHeader !== "XX")
          return Response.json({ country: countryHeader });
        const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
        const ip = forwarded || request.headers.get("x-real-ip") || "";
        if (!ip || ip === "127.0.0.1" || ip === "::1") return Response.json({ country: null });
        try {
          const response = await fetch("https://ipapi.co/" + encodeURIComponent(ip) + "/country/", {
            headers: { Accept: "text/plain" },
            signal: AbortSignal.timeout(2500),
          });
          const country = (await response.text()).trim().toUpperCase();
          return Response.json({ country: /^[A-Z]{2}$/.test(country) ? country : null });
        } catch {
          return Response.json({ country: null });
        }
      },
    },
  },
});
