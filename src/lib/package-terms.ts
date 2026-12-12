export type PackageTerms = {
  image_commitment_min?: number | null;
  image_commitment_max?: number | null;
  video_commitment_max?: number | null;
  entitlements?: Record<string, unknown> | null;
};

export function productionFeatures(plan: PackageTerms): string[] {
  const e = plan.entitlements ?? {};
  const features: string[] = [];
  if (plan.image_commitment_max != null) features.push(`${plan.image_commitment_min ?? 0}–${plan.image_commitment_max} AI-generated images per month`);
  if (plan.video_commitment_max != null) features.push(plan.video_commitment_max === 0 ? "No included video production" : `${plan.video_commitment_max} AI-generated videos per month`);
  if (Number(plan.video_commitment_max) > 0 && e['video_duration_seconds']) features.push(`${e['video_duration_seconds']}-second videos, ${e['video_resolution']}${e['video_sound'] === true ? ', with sound' : ''}`);
  if (e['connected_account_allowance'] != null) features.push(`${e['connected_account_allowance']} connected social platform/account`);
  if (typeof e['ai_operating_capacity'] === 'string') features.push(e['ai_operating_capacity']);
  if (Array.isArray(e['features'])) features.push(...e['features'].filter((v): v is string => typeof v === 'string'));
  return features;
}

export function productionAllowed(limit: number | null, used: number): boolean {
  return limit === null || used < limit;
}

export function videoSpecificationAllowed(e: Record<string, unknown>, duration: number, resolution: string, sound: boolean): boolean {
  return (e['video_duration_seconds'] == null || duration === e['video_duration_seconds'])
    && (e['video_resolution'] == null || resolution === e['video_resolution'])
    && (e['video_sound'] == null || sound === e['video_sound']);
}