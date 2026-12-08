import type { SampleProfile } from "./models";
// In-memory prototype profile only. No credentials are stored and no account is created.
let sampleProfile: SampleProfile = {
  name: "Alex Morgan",
  email: "alex@example.com",
  businessName: "",
};
export const mockProfileService = {
  get: () => ({ ...sampleProfile }),
  update: (profile: SampleProfile) => {
    sampleProfile = { ...profile };
  },
};
