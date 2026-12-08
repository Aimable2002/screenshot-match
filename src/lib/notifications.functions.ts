import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { requiredEnv } from "./provider-http.server";

async function notificationUser(token: string) {
  const client = createClient(
    requiredEnv("KALIZA_SUPABASE_URL"),
    requiredEnv("KALIZA_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired.");
  return data.user;
}
export const getMyNotifications = createServerFn({ method: "POST" })
  .inputValidator((v) => z.object({ accessToken: z.string().min(20) }).parse(v))
  .handler(async ({ data }) => {
    const user = await notificationUser(data.accessToken);
    const admin = getAdminClient();
    const { data: items, error } = await admin
      .from("notifications")
      .select(
        "id,business_id,channel,category,title,body,status,created_at,sent_at,read_at,metadata",
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) throw new Error("Notifications could not be loaded.");
    return items ?? [];
  });
export const markNotificationRead = createServerFn({ method: "POST" })
  .inputValidator((v) =>
    z.object({ accessToken: z.string().min(20), notificationId: z.string().uuid() }).parse(v),
  )
  .handler(async ({ data }) => {
    const user = await notificationUser(data.accessToken);
    const admin = getAdminClient();
    const { error } = await admin
      .from("notifications")
      .update({ status: "read", read_at: new Date().toISOString() })
      .eq("id", data.notificationId)
      .eq("user_id", user.id);
    if (error) throw new Error("Notification could not be marked as read.");
    return { ok: true as const };
  });
