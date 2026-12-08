import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getAdminClient } from "./supabase-admin.server";
import { DATA_POLICY_VERSION, TERMS_VERSION } from "./data-policy";

const signUpSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72),
  acceptedTerms: z.literal(true),
  termsVersion: z.literal(TERMS_VERSION),
  dataPolicyVersion: z.literal(DATA_POLICY_VERSION),
});

/** Creates an account only after the user accepts the current service terms. */
export const registerAccount = createServerFn({ method: "POST" })
  .inputValidator((d) => signUpSchema.parse(d))
  .handler(async ({ data }) => {
    const admin = getAdminClient();
    const acceptedAt = new Date().toISOString();
    const { error } = await admin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { full_name: data.fullName },
      app_metadata: {
        legal_terms_accepted: true,
        legal_terms_version: data.termsVersion,
        legal_terms_accepted_at: acceptedAt,
        data_policy_version: data.dataPolicyVersion,
        data_policy_acknowledged_at: acceptedAt,
      },
    });
    if (error) {
      const taken = /already|registered|exists/i.test(error.message);
      if (!taken) console.error("registerAccount failed", error.message);
      return {
        ok: false as const,
        error: taken
          ? "An account with this email already exists."
          : "We couldn't create your account. Please try again.",
      };
    }
    return { ok: true as const };
  });
