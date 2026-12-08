// @lovable.dev/vite-tanstack-config already includes the TanStack Start, React,
// Tailwind, Nitro and path-alias plugins. Do not register duplicates here.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

function loadPrivateEnvironmentFile() {
  const file = resolve(process.cwd(), ".environment");
  try {
    const source = readFileSync(file, "utf8");
    for (const line of source.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const separator = trimmed.indexOf("=");
      if (separator < 1) continue;
      const key = trimmed.slice(0, separator).trim();
      let value = trimmed.slice(separator + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // Netlify and CI inject environment variables directly; .environment is local-only.
  }
}

loadPrivateEnvironmentFile();

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    server: { entry: "server" },
  },
  vite: {
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(process.env["VITE_SUPABASE_URL"] || process.env["KALIZA_SUPABASE_URL"] || ""),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
          process.env["KALIZA_SUPABASE_PUBLISHABLE_KEY"] ||
          "",
      ),
    },
  },
});
