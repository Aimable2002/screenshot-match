import { createClient } from "@supabase/supabase-js";

export function getAdminClient() {
  const url = process.env["KALIZA_SUPABASE_URL"];
  const key = process.env["KALIZA_SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) throw new Error("Supabase is not configured");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
