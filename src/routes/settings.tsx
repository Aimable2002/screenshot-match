import { userFacingErrorMessage } from "@/lib/user-facing-errors";
import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { ShellPage } from "@/components/app/app-shell";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, LoaderCircle, UserRound } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/kit";
import { supabase } from "@/lib/supabase";
import { startPhoneVerification, verifyPhoneNumber } from "@/lib/phone-verification.functions";

type CampaignPermission = {
  businessId: string;
  businessName: string;
  monitoringEnabled: boolean;
  allowAgentPause: boolean;
};

type Preferences = {
  lowBalance: boolean;
  campaignUpdates: boolean;
  paymentUpdates: boolean;
  inAppEnabled: boolean;
  smsEnabled: boolean;
};

const defaults: Preferences = {
  lowBalance: true,
  campaignUpdates: true,
  paymentUpdates: true,
  inAppEnabled: true,
  smsEnabled: true,
};

export const Route = createFileRoute("/settings")({
  ssr: false,
  beforeLoad: async () => { const { data } = await supabase.auth.getSession(); if (!data.session) throw redirect({ to: "/login" }); },
  head: () => ({
    meta: [
      { title: "Settings — Kaliza" },
      { property: "og:title", content: "Settings — Kaliza" },
      { property: "og:description", content: "Manage your account and notification preferences." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "description", content: "Manage your account and notification preferences." },
    ],
  }),
  component: () => <ShellPage title="Settings"><SettingsPage /></ShellPage>,
});

function SettingsPage() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [preferences, setPreferences] = useState<Preferences>(defaults);
  const [campaignPermissions, setCampaignPermissions] = useState<CampaignPermission[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const [{ data }, stored, businessRows] = await Promise.all([
        supabase.auth.getUser(),
        supabase
          .from("notification_preferences")
          .select("low_balance,campaign_updates,payment_updates,in_app_enabled,sms_enabled")
          .maybeSingle(),
        supabase.from("businesses").select("id,name").order("created_at", { ascending: true }),
      ]);
      if (!mounted) return;
      setName(String(data.user?.user_metadata?.["full_name"] ?? ""));
      setPhone(String(data.user?.phone ?? ""));
      setVerifiedPhone(String(data.user?.phone ?? ""));
      setPhoneVerified(Boolean(data.user?.phone_confirmed_at));
      const ownedBusinesses = businessRows.data ?? [];
      const businessIds = ownedBusinesses.map((business) => business.id);
      const { data: permissionRows } = businessIds.length
        ? await supabase
            .from("campaign_agent_permissions")
            .select("business_id,monitoring_enabled,allow_agent_pause")
            .in("business_id", businessIds)
        : { data: [] as { business_id: string; monitoring_enabled: boolean; allow_agent_pause: boolean }[] };
      setCampaignPermissions(ownedBusinesses.map((business) => {
        const permission = permissionRows?.find((row) => row.business_id === business.id);
        return {
          businessId: business.id,
          businessName: business.name,
          monitoringEnabled: permission?.monitoring_enabled ?? true,
          allowAgentPause: permission?.allow_agent_pause ?? true,
        };
      }));
      if (stored.data)
        setPreferences({
          lowBalance: stored.data.low_balance,
          campaignUpdates: stored.data.campaign_updates,
          paymentUpdates: stored.data.payment_updates,
          inAppEnabled: stored.data.in_app_enabled,
          smsEnabled: stored.data.sms_enabled,
        });
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const sendVerification = useMutation({
    mutationFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return startPhoneVerification({
        data: { accessToken: session.session.access_token, phone: phone.trim() },
      });
    },
    onSuccess: (result) => {
      if (result.alreadyVerified) {
        setPhoneVerified(true);
        setVerifiedPhone(phone.trim());
        setNotice("This phone number is already verified.");
        return;
      }
      setChallengeId(result.challengeId);
      setVerificationCode("");
      setNotice("A verification code was sent through Bird. It expires in 10 minutes.");
      setError(null);
    },
    onError: (error) =>
      setError(userFacingErrorMessage(error, "Verification code could not be sent.")),
  });
  const verifyPhone = useMutation({
    mutationFn: async () => {
      if (!challengeId) throw new Error("Request a verification code first.");
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Sign in again.");
      return verifyPhoneNumber({
        data: { accessToken: session.session.access_token, challengeId, code: verificationCode },
      });
    },
    onSuccess: (result) => {
      setPhoneVerified(true);
      setVerifiedPhone(result.phone);
      setPhone(result.phone);
      setChallengeId(null);
      setVerificationCode("");
      setNotice("Your phone number is verified. Bird SMS notifications can now be delivered.");
      setError(null);
    },
    onError: (error) =>
      setError(userFacingErrorMessage(error, "Phone verification failed.")),
  });

  async function save() {
    if (preferences.smsEnabled && !phoneVerified) {
      setError("Verify your phone number before enabling SMS notifications.");
      return;
    }
    setSaving(true);
    setNotice(null);
    setError(null);
    const { error: authError } = await supabase.auth.updateUser({
      data: { full_name: name.trim() },
    });
    if (authError) {
      setError("Account details could not be saved. Please try again.");
      setSaving(false);
      return;
    }
    const { data: userData } = await supabase.auth.getUser();
    const { error: preferencesError } = await supabase.from("notification_preferences").upsert({
      user_id: userData.user?.id,
      low_balance: preferences.lowBalance,
      campaign_updates: preferences.campaignUpdates,
      payment_updates: preferences.paymentUpdates,
      in_app_enabled: preferences.inAppEnabled,
      sms_enabled: preferences.smsEnabled,
      updated_at: new Date().toISOString(),
    });
    if (preferencesError) {
      setError("Account details were saved, but notification preferences could not be saved.");
      setSaving(false);
      return;
    }
    const { error: permissionsError } = await supabase
      .from("campaign_agent_permissions")
      .upsert(
        campaignPermissions.map((permission) => ({
          business_id: permission.businessId,
          monitoring_enabled: permission.monitoringEnabled,
          allow_agent_pause: permission.allowAgentPause,
          updated_at: new Date().toISOString(),
        })),
        { onConflict: "business_id" },
      );
    if (permissionsError) {
      setError("Notification preferences were saved, but campaign agent permissions could not be saved.");
      setSaving(false);
      return;
    }
    setNotice("Your account details, notifications and agent permissions have been saved.");
    setSaving(false);
  }

  function updatePreference(key: keyof Preferences, checked: boolean) {
    setPreferences((current) => ({ ...current, [key]: checked }));
    setNotice(null);
  }

  return (
    <div className="account-page settings-page">
      <PageHeader
        title="Settings"
        description="Your account and the updates you want to receive."
        actions={<div className="flex flex-wrap gap-2"><Button variant="outline" asChild><Link to="/campaign-monitoring">Campaign learning</Link></Button><Button variant="ghost" asChild><Link to="/">Back to agent</Link></Button></div>}
      />
      <section className="border-y border-border/70 py-6">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-muted">
            <UserRound className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-semibold">Account details</h2>
            <p className="text-xs text-muted-foreground">
              Used for your Kaliza account and service updates.
            </p>
          </div>
        </div>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="name">Full name</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={loading}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="phone">Verified phone number for SMS alerts</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="phone"
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (e.target.value !== verifiedPhone) {
                    setPhoneVerified(false);
                    setPreferences((current) => ({ ...current, smsEnabled: false }));
                  }
                  setChallengeId(null);
                }}
                disabled={loading}
                placeholder="+250…"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => sendVerification.mutate()}
                disabled={
                  loading ||
                  sendVerification.isPending ||
                  !/^\+[1-9]\d{7,14}$/.test(phone.trim()) ||
                  (phoneVerified && phone.trim() === verifiedPhone)
                }
              >
                {sendVerification.isPending
                  ? "Sending code…"
                  : phoneVerified && phone === verifiedPhone
                    ? "Verified"
                    : "Send verification code"}
              </Button>
            </div>
            {phoneVerified && phone === verifiedPhone ? (
              <p className="text-xs text-success">
                This number is verified and eligible for Bird SMS notifications.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Enter an international number in E.164 format, for example +2507XXXXXXXX, then
                verify it before enabling SMS.
              </p>
            )}
            {challengeId && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  aria-label="Six digit verification code"
                  inputMode="numeric"
                  maxLength={6}
                  value={verificationCode}
                  onChange={(e) =>
                    setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="6-digit code"
                />
                <Button
                  type="button"
                  onClick={() => verifyPhone.mutate()}
                  disabled={verifyPhone.isPending || verificationCode.length !== 6}
                >
                  {verifyPhone.isPending ? "Verifying…" : "Verify number"}
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
      <section className="space-y-5">
        <div>
          <h2 className="font-semibold">Agent permissions</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Choose what Kaliza may do automatically for each business. Campaign pausing is enabled by default to protect your remaining advertising budget. Resuming campaigns and changing budgets or strategy still require your approval.
          </p>
        </div>
        {campaignPermissions.length ? campaignPermissions.map((permission) => (
          <div key={permission.businessId} className="space-y-4 rounded-xl border border-border/70 p-4">
            <h3 className="text-sm font-semibold">{permission.businessName}</h3>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Monitor running campaigns</p>
                <p className="mt-1 text-xs text-muted-foreground">Let Kaliza periodically analyze campaign delivery and performance.</p>
              </div>
              <Switch checked={permission.monitoringEnabled} onCheckedChange={(checked) => setCampaignPermissions((current) => current.map((item) => item.businessId === permission.businessId ? { ...item, monitoringEnabled: checked } : item))} aria-label={`Monitor campaigns for ${permission.businessName}`} disabled={loading} />
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-4">
              <div>
                <p className="text-sm font-medium">Pause failing campaigns automatically</p>
                <p className="mt-1 text-xs text-muted-foreground">Allow Kaliza to pause a campaign when evidence indicates continued spending may waste your budget.</p>
              </div>
              <Switch checked={permission.allowAgentPause} onCheckedChange={(checked) => setCampaignPermissions((current) => current.map((item) => item.businessId === permission.businessId ? { ...item, allowAgentPause: checked } : item))} aria-label={`Allow automatic campaign pausing for ${permission.businessName}`} disabled={loading || !permission.monitoringEnabled} />
            </div>
          </div>
        )) : <p className="text-sm text-muted-foreground">Create a business profile to configure its campaign agent permissions.</p>}
      </section>
      <section className="space-y-5">
        <div>
          <h2 className="font-semibold">Notifications</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Choose which in-app and message updates you want. Delivery channels depend on the Bird
            connection.
          </p>
        </div>
        {(
          [
            [
              "lowBalance",
              "Low advertising balance",
              "When funds approach the configured minimum.",
            ],
            [
              "campaignUpdates",
              "Campaign updates",
              "When campaigns launch, pause or need attention.",
            ],
            [
              "paymentUpdates",
              "Payments and withdrawals",
              "When deposits or withdrawal requests change status.",
            ],
            [
              "inAppEnabled",
              "In-app notifications",
              "Show updates in your Kaliza notification inbox.",
            ],
            [
              "smsEnabled",
              "SMS notifications",
              "Send eligible updates to your verified phone number through Bird.",
            ],
          ] as const
        ).map(([key, title, description]) => (
          <div
            key={key}
            className="flex items-center justify-between gap-4 border-b border-border/60 pb-4"
          >
            <div>
              <p className="text-sm font-medium">{title}</p>
              <p className="mt-1 text-xs text-muted-foreground">{description}</p>
            </div>
            <Switch
              checked={preferences[key]}
              onCheckedChange={(checked) => updatePreference(key, checked)}
              aria-label={title}
              disabled={loading || (key === "smsEnabled" && !phoneVerified)}
            />
          </div>
        ))}
        {!phoneVerified && (
          <p className="text-xs text-muted-foreground">
            SMS notifications remain unavailable until your phone number is verified.
          </p>
        )}
      </section>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-center gap-2 text-sm text-success">
          <Check className="h-4 w-4" /> {notice}
        </p>
      )}
      <div className="flex justify-end">
        <Button onClick={save} disabled={loading || saving}>
          {saving ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}{" "}
          Save changes
        </Button>
      </div>
    </div>
  );
}
