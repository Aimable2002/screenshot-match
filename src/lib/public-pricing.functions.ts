import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";

export const getPublicSubscriptionPlans = createServerFn({ method: "GET" }).handler(async () => {
  const url = process.env['KALIZA_SUPABASE_URL'];
  const key = process.env['KALIZA_SUPABASE_PUBLISHABLE_KEY'];
  if (!url || !key) throw new Error("Plans are temporarily unavailable.");
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      if (key.startsWith('sb_') && headers.get('Authorization') === `Bearer ${key}`) headers.delete('Authorization');
      headers.set('apikey', key);
      return fetch(input, { ...init, headers });
    } },
  });
  const { data, error } = await client.from('subscription_plans')
    .select('id,code,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements,image_commitment_min,image_commitment_max,video_commitment_min,video_commitment_max')
    .eq('active', true).order('sort_order').limit(100);
  if (error) throw new Error("Plans are temporarily unavailable.");
  return (data ?? []).filter(plan => plan.entitlements?.['public_visible'] !== false);
});