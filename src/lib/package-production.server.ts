import type { getAdminClient } from "./supabase-admin.server";

type ProductionPlanSnapshot = {
  entitlements?: Record<string, unknown>;
  video_commitment_max?: number | null;
};

export async function getVideoUpgradeTarget(admin: ReturnType<typeof getAdminClient>) {
  const { data } = await admin
    .from("subscription_plans")
    .select("id,name")
    .eq("active", true)
    .gt("video_commitment_max", 0)
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

export async function getProductionVideoTerms(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await admin
    .from("subscriptions")
    .select("plan_snapshot,subscription_plans(entitlements,video_commitment_max)")
    .eq("user_id", userId)
    .eq("status", "active")
    .gt("current_period_end", new Date().toISOString())
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    const target = await getVideoUpgradeTarget(admin);
    throw new Error(
      "KALIZA_UPGRADE_REQUIRED:video_generation" +
        (target ? ":" + target.id + ":" + target.name : ""),
    );
  }

  const snapshot = data.plan_snapshot as ProductionPlanSnapshot | null;
  const relation = Array.isArray(data.subscription_plans)
    ? data.subscription_plans[0]
    : data.subscription_plans;

  return {
    entitlements: snapshot?.entitlements ?? relation?.entitlements ?? {},
    video_commitment_max:
      snapshot?.video_commitment_max ?? relation?.video_commitment_max ?? null,
  };
}
