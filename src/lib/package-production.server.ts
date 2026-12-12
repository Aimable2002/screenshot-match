import type { getAdminClient } from "./supabase-admin.server";

export async function getProductionVideoTerms(admin: ReturnType<typeof getAdminClient>, userId: string): Promise<Record<string, unknown>> {
  const { data, error } = await admin.from('subscriptions')
    .select('plan_snapshot,subscription_plans(entitlements)')
    .eq('user_id', userId).eq('status', 'active')
    .gt('current_period_end', new Date().toISOString()).limit(1).maybeSingle();
  if (error || !data) throw new Error('An active subscription is required for creative production.');
  const snapshot = data.plan_snapshot as { entitlements?: Record<string, unknown> } | null;
  const relation = Array.isArray(data.subscription_plans) ? data.subscription_plans[0] : data.subscription_plans;
  return snapshot?.entitlements ?? relation?.entitlements ?? {};
}