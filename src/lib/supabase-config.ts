// Public browser configuration is supplied by the project owner through .environment
// locally and Netlify environment variables in deployed environments.
// Public values (safe in code) used when a build has no env vars, e.g. the Lovable preview.
export const SUPABASE_URL =
  import.meta.env["VITE_SUPABASE_URL"] || "https://vfucfdwdlqxqpukikyqz.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || "sb_publishable_dEMIzSH1fc7pN6jTDm5t1g_IVTtMiQ_";

if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  console.warn(
    "Kaliza Supabase browser configuration is missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.",
  );
}
