import { createClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabase-config";

const supabaseUrl = SUPABASE_URL || "https://supabase-not-configured.invalid";
const supabasePublishableKey = SUPABASE_PUBLISHABLE_KEY || "missing-project-publishable-key";

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    ...(typeof window !== "undefined" ? { storage: window.localStorage } : {}),
  },
});
