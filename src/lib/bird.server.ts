import { createHash } from "node:crypto";
import { providerJson, requiredEnv } from "./provider-http.server";

function birdBaseUrl() {
  const key = requiredEnv("BIRD_API_KEY");
  const match = /^bk_([a-z0-9]+)_/.exec(key);
  if (!match?.[1]) throw new Error("BIRD_API_KEY must be a regional Bird workspace key.");
  return `https://${match[1]}.platform.bird.com`;
}

async function birdRequest<T extends object>(path: string, body: unknown, idempotencyKey: string) {
  return providerJson<T>(
    `${birdBaseUrl()}${path}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requiredEnv("BIRD_API_KEY")}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(body),
    },
    { outcomeUnknownOnNetwork: true, outcomeUnknownOnHttpError: true },
  );
}

/** Bird Verify owns OTP generation, expiry, delivery routing and attempt limits. */
export async function createBirdVerification(to: string, idempotencyKey: string) {
  return birdRequest<{ id: string; status: string; expires_at?: string }>(
    "/v1/verify/verifications",
    { to: { phone_number: to }, options: { channels: ["sms"] }, metadata: { source: "kaliza-phone-verification" } },
    idempotencyKey,
  );
}

/** Bird Verify checks by recipient; no workspace ID or verification ID is required. */
export async function checkBirdVerification(to: string, code: string, challengeId: string) {
  return birdRequest<{ success: boolean; reason?: string; attempts_remaining?: number }>(
    "/v1/verify/verifications/check",
    { to: { phone_number: to }, code },
    `bird-verify-check-${createHash("sha256").update(`${challengeId}:${code}`).digest("hex")}`,
  );
}


let cachedMessagingProfile: { id: string; expiresAt: number } | null = null;

async function getBirdMessagingProfileId() {
  if (cachedMessagingProfile && cachedMessagingProfile.expiresAt > Date.now()) return cachedMessagingProfile.id;
  const response = await fetch(`${birdBaseUrl()}/v1/sms/messaging-profiles?limit=50`, {
    method: "GET",
    headers: { Authorization: `Bearer ${requiredEnv("BIRD_API_KEY")}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    if (response.status === 403)
      throw new Error("Bird API key needs sms_management read access to discover the workspace's default SMS messaging profile.");
    throw new Error(`Bird could not list SMS messaging profiles (${response.status}).`);
  }
  const payload = await response.json() as { data?: Array<Record<string, unknown>> };
  const profiles = (payload.data ?? []).filter((profile) => Array.isArray(profile["senders"]) && (profile["senders"] as unknown[]).length > 0);
  const named = profiles.filter((profile) => ["kaliza", "default", "notifications"].includes(String(profile["name"] ?? "").toLowerCase()));
  const transactional = profiles.filter((profile) => profile["default_category"] === "transactional");
  const candidates = named.length === 1 ? named : transactional.length === 1 ? transactional : profiles.length === 1 ? profiles : [];
  if (candidates.length !== 1 || typeof candidates[0]?.["id"] !== "string")
    throw new Error("Create one Bird SMS messaging profile with an approved sender and transactional default; Kaliza will discover it automatically, so no profile ID is needed.");
  const id = candidates[0]["id"] as string;
  cachedMessagingProfile = { id, expiresAt: Date.now() + 5 * 60_000 };
  return id;
}

/** Sends one transactional SMS using a configured sender or an auto-discovered Bird messaging profile. */
export async function sendBirdSms(input: { to: string; body: string; idempotencyKey: string }) {
  const originator = process.env["BIRD_SMS_ORIGINATOR"]?.trim();
  const profileId = originator ? undefined : await getBirdMessagingProfileId();
  return birdRequest<Record<string, unknown>>(
    "/v1/sms/messages",
    {
      to: input.to,
      text: input.body,
      category: "transactional",
      ...(originator ? { from: originator } : { messaging_profile_id: profileId }),
    },
    input.idempotencyKey,
  );
}
