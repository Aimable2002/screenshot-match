import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Film,
  Image as ImageIcon,
} from "lucide-react";
import { getPublicSubscriptionPlans } from "@/lib/public-pricing.functions";
import { productionFeatures } from "@/lib/package-terms";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Brand, Mascot } from "@/features/agent/brand";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { registerAccount } from "@/lib/auth.functions";
import { DATA_POLICY_VERSION, DATA_POLICY_SUMMARY, TERMS_VERSION } from "@/lib/data-policy";
export function PublicLayout({ children }: { children: ReactNode }) {
  const { session, isLoading } = useAuth();
  const userLabel = session?.user.user_metadata?.full_name
    || session?.user.user_metadata?.name
    || session?.user.email
    || "Your account";

  const signOut = async () => {
    await supabase.auth.signOut();
    window.location.assign("/website");
  };

  return (
    <div className="public-shell">
      <nav className="public-nav">
        <Link to="/website">
          <Brand />
        </Link>
        <div className="public-nav-links">
          <Link to="/how-it-works" className="desktop-only">
            How it works
          </Link>
          <Link to="/pricing">Pricing</Link>
          {isLoading ? (
            <span className="text-sm text-muted-foreground" aria-live="polite">Checking account…</span>
          ) : session ? (
            <>
              <span className="hidden max-w-40 truncate text-sm text-muted-foreground sm:inline" title={userLabel}>
                {userLabel}
              </span>
              <Button size="sm" asChild>
                <Link to="/">Open workspace</Link>
              </Button>
              <Button size="sm" variant="ghost" onClick={signOut}>Sign out</Button>
            </>
          ) : (
            <>
              <Link to="/login">Log in</Link>
              <Button size="sm" asChild>
                <Link to="/register">Explore intelligence</Link>
              </Button>
            </>
          )}
        </div>
      </nav>
      {children}
      <footer className="public-footer">
        <span>© 2026 Kaliza · Business intelligence for growth</span>
        <span className="flex gap-4">
          <Link to="/terms">Terms</Link>
          <Link to="/how-it-works">How it works</Link>
          <Link to="/">Workspace</Link>
        </span>
      </footer>
    </div>
  );
}
export function HowItWorks() {
  const steps = [
    [
      "Build business context",
      "Share your business, goals, documents and the questions you need to answer.",
    ],
    [
      "Connect intelligence",
      "Kaliza combines your business knowledge with relevant research and eligible shared insights.",
    ],
    [
      "Discover what matters",
      "Explore opportunities, compare options and see the evidence and reasoning behind findings.",
    ],
    [
      "Act and learn",
      "Use available capabilities to test decisions, measure activity and build better evidence.",
    ],
  ];
  return (
    <PublicLayout>
      <section className="public-section">
        <h1>Business intelligence, connected to action.</h1>
        <p className="section-intro">
          Kaliza connects your business context, market research and eligible shared intelligence to help you understand your position, discover opportunities and make better-informed decisions.
        </p>
        {steps.map(([t, d], i) => (
          <div className="public-step" key={t}>
            <span className="step-number">0{i + 1}</span>
            <div>
              <h3>{t}</h3>
              <p>{d}</p>
            </div>
          </div>
        ))}
        <Button className="mt-8" asChild>
          <Link to="/register">
            Start with business intelligence <ArrowRight />
          </Link>
        </Button>
      </section>
    </PublicLayout>
  );
}
export function Pricing() {
  const plans = useQuery({
    queryKey: ["public-subscription-plans"],
    queryFn: () => getPublicSubscriptionPlans(),
    staleTime: 0,
    refetchInterval: 30_000,
  });

  type Plan = NonNullable<typeof plans.data>[number];
  const money = (plan: Plan) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: plan.currency,
      maximumFractionDigits: plan.currency_precision,
    }).format(Number(plan.price_minor) / Math.pow(10, plan.currency_precision));

  // Marketing copy belongs to the product UI. Only commercial figures are catalogue data.
  const packageContent: Record<string, {
    name: string;
    eyebrow: string;
    description: string;
    audience: string;
    features: string[];
    featured?: boolean;
  }> = {
    campaign_starter_2026: {
      name: "Campaign Starter",
      eyebrow: "Your first step",
      description: "For a first campaign with essential research, creative preparation and publishing.",
      audience: "For a focused first campaign",
      features: ["Essential business research", "First-campaign strategy and preparation", "5–10 AI-generated images per month", "Publishing to one connected social account", "Basic campaign monitoring"],
    },
    starter_2026: {
      name: "Starter",
      eyebrow: "Build consistency",
      description: "For regular content production and ongoing campaign support.",
      audience: "For growing businesses",
      features: ["Business and audience research", "Structured marketing strategy", "30–50 AI-generated images per month", "Social content publishing", "Campaign monitoring and recommendations"],
    },
    growth_2026: {
      name: "Growth",
      eyebrow: "Most popular",
      description: "For businesses that need more creative volume, video production and campaign optimization.",
      audience: "For businesses ready to scale",
      features: ["Advanced business and audience research", "Creative variations for testing", "50–75 AI-generated images per month", "5 × 10-second 1080p videos with sound", "Campaign monitoring and optimization"],
      featured: true,
    },
    business_2026: {
      name: "Business",
      eyebrow: "More operating room",
      description: "For businesses managing a larger volume of creative and active campaigns.",
      audience: "For established marketing needs",
      features: ["Deeper market and audience research", "Creative variations and testing", "75–100 AI-generated images per month", "10 × 10-second 1080p videos with sound", "Campaign monitoring and optimization"],
    },
    business_plus_2026: {
      name: "Business Plus",
      eyebrow: "Maximum capacity",
      description: "For high-volume marketing operations with the largest included production allowance.",
      audience: "For ambitious, high-volume teams",
      features: ["Extensive business, audience and market research", "High-volume creative production and experimentation", "150–200 AI-generated images per month", "20 × 10-second 1080p videos with sound", "Campaign monitoring and optimization"],
    },
  };

  const packageDetails: Record<string, { research: string; strategy: string; creative: string; monitoring: string; aiCapacity: string }> = {
    campaign_starter_2026: { research: "Essential business research", strategy: "First-campaign direction", creative: "AI-assisted creative preparation", monitoring: "Basic campaign monitoring", aiCapacity: "Essential" },
    starter_2026: { research: "Business and audience research", strategy: "Structured marketing strategy", creative: "Consistent creative production", monitoring: "Performance monitoring and recommendations", aiCapacity: "Increased" },
    growth_2026: { research: "Advanced business and audience research", strategy: "Growth-focused marketing strategy", creative: "Creative variations and experimentation", monitoring: "Campaign monitoring and optimization", aiCapacity: "Greater than Starter" },
    business_2026: { research: "Deeper market and audience research", strategy: "Expanded marketing strategy", creative: "Higher-volume creative variations and testing", monitoring: "Campaign monitoring and optimization", aiCapacity: "Higher than Growth" },
    business_plus_2026: { research: "Extensive business, audience and market research", strategy: "Comprehensive marketing strategy", creative: "High-volume creative production and experimentation", monitoring: "Campaign monitoring and optimization", aiCapacity: "Highest package capacity" },
  };

  return (
    <PublicLayout>
      <section className="public-section pricing-page">
        <div className="pricing-heading">
          <p className="pricing-eyebrow">Kaliza marketing plans</p>
          <h1>Choose the capacity to move your marketing forward.</h1>
          <p className="section-intro">
            Every plan brings strategy, creative production and campaign intelligence together. Choose the level of support that fits your next stage.
          </p>
        </div>

        {plans.isLoading && <p className="response-meta" role="status">Loading available packages…</p>}
        {plans.error && <p className="form-error" role="alert">{plans.error.message}</p>}
        {!plans.isLoading && !plans.error && !plans.data?.length && (
          <p className="response-meta">No subscription packages are currently available. Please check back soon.</p>
        )}

        {!!plans.data?.length && (
          <div className="pricing-packages">
            {plans.data.map((plan) => {
              const content = packageContent[plan.code] ?? {
                name: "Custom package",
                eyebrow: "Monthly plan",
                description: "A tailored level of AI-powered marketing support for your business.",
                audience: "For your next stage",
                features: ["Business research and strategy", "AI-assisted creative production", "Campaign publishing", "Performance monitoring"],
              };
              const images = plan.image_commitment_max == null
                ? null
                : { min: plan.image_commitment_min ?? 0, max: plan.image_commitment_max };
              const videos = Number(plan.video_commitment_max ?? 0);
              
              return (
                <article className={`pricing-card pricing-tier-card ${content.featured ? "is-featured" : ""}`} key={plan.id}>
                  <header className="pricing-tier-header">
                    <div>
                      <h2>{content.name}</h2>
                    </div>
                    {content.featured && <span className="pricing-popular">Popular</span>}
                  </header>

                  <div className="pricing-tier-price">
                    <strong>{money(plan)}</strong>
                    <span>{plan.billing_period === "yearly" ? "/ year" : "/ month"}</span>
                  </div>

                  <p className="pricing-tier-description">{content.description}</p>

                  <div className="pricing-allowances" aria-label="Monthly creative production">
                    <div className="pricing-allowance">
                      <span className="pricing-allowance-label">Images</span>
                      <strong>{images ? `${images.min}–${images.max}` : "—"}</strong>
                      <small>per month</small>
                    </div>
                    <div className="pricing-allowance">
                      <span className="pricing-allowance-label">Videos</span>
                      <strong>{videos || "—"}</strong>
                      <small>{videos ? "per month" : "not included"}</small>
                    </div>
                  </div>
                  {videos > 0 && <p className="pricing-video-note">10-second · 1080p · with sound</p>}

                  <div className="pricing-tier-includes">
                    <p>Included in this plan</p>
                    <ul>
                      {content.features.map((feature) => (
                        <li key={feature}><Check size={16} aria-hidden="true" /><span>{feature}</span></li>
                      ))}
                    </ul>
                  </div>
                  <a className="pricing-tier-cta" href={`/register?plan=${encodeURIComponent(plan.id)}`}>
                    Choose {content.name}<ArrowRight size={16} />
                  </a>
                </article>
              );
            })}
          </div>
        )}

        {!!plans.data?.length && (
          <section className="pricing-comparison" aria-labelledby="pricing-comparison-title">
            <div className="pricing-comparison-heading">
              <div>
                <p className="pricing-eyebrow">Side-by-side details</p>
                <h2 id="pricing-comparison-title">Compare all package features</h2>
                <p>See exactly what each package includes before choosing.</p>
              </div>
            </div>
            <div className="pricing-table-scroll">
              <table className="pricing-feature-table">
                <thead>
                  <tr>
                    <th scope="col">Included features</th>
                    {plans.data.map((plan) => (
                      <th scope="col" key={plan.id}>
                        <span>{packageContent[plan.code]?.name ?? "Custom package"}</span>
                        <strong>{money(plan)}</strong>
                        <small>{plan.billing_period === "yearly" ? "per year" : "per month"}</small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="pricing-table-group"><th colSpan={plans.data.length + 1}>Creative production</th></tr>
                  <tr>
                    <th scope="row">AI-generated images</th>
                    {plans.data.map((plan) => <td key={plan.id}>{plan.image_commitment_max == null ? "Not specified" : `${plan.image_commitment_min ?? 0}–${plan.image_commitment_max} / month`}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">AI-generated videos</th>
                    {plans.data.map((plan) => <td key={plan.id}>{Number(plan.video_commitment_max ?? 0) > 0 ? `${plan.video_commitment_max} / month` : "Not included"}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Video format</th>
                    {plans.data.map((plan) => <td key={plan.id}>{Number(plan.video_commitment_max ?? 0) > 0 ? "10-second · 1080p · with sound" : "—"}</td>)}
                  </tr>
                  <tr className="pricing-table-group"><th colSpan={plans.data.length + 1}>Marketing intelligence & AI</th></tr>
                  <tr>
                    <th scope="row">Business and market research</th>
                    {plans.data.map((plan) => <td key={plan.id}>{packageDetails[plan.code]?.research ?? "Included"}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Marketing strategy</th>
                    {plans.data.map((plan) => <td key={plan.id}>{packageDetails[plan.code]?.strategy ?? "Included"}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">AI operating capacity</th>
                    {plans.data.map((plan) => <td key={plan.id}>{packageDetails[plan.code]?.aiCapacity ?? "Included"}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">AI agent conversations</th>
                    {plans.data.map((plan) => <td key={plan.id}>Included · AI usage allowance applies</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Shared business intelligence</th>
                    {plans.data.map((plan) => <td key={plan.id}>Included</td>)}
                  </tr>
                  <tr className="pricing-table-group"><th colSpan={plans.data.length + 1}>Publishing & campaign management</th></tr>
                  <tr>
                    <th scope="row">Social content publishing</th>
                    {plans.data.map((plan) => <td key={plan.id}>Included</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Creative testing and variations</th>
                    {plans.data.map((plan) => <td key={plan.id}>{packageDetails[plan.code]?.creative ?? "Included"}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Campaign monitoring</th>
                    {plans.data.map((plan) => <td key={plan.id}>{packageDetails[plan.code]?.monitoring ?? "Included"}</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Connected social accounts</th>
                    {plans.data.map((plan) => <td key={plan.id}>{plan.entitlements?.["connected_account_allowance"] == null ? "Not specified in package terms" : String(plan.entitlements["connected_account_allowance"])}</td>)}
                  </tr>
                  <tr className="pricing-table-group"><th colSpan={plans.data.length + 1}>Communications & funding</th></tr>
                  <tr>
                    <th scope="row">AI agent messages</th>
                    {plans.data.map((plan) => <td key={plan.id}>No fixed message quota; AI usage allowance applies</td>)}
                  </tr>
                  <tr>
                    <th scope="row">In-app notifications</th>
                    {plans.data.map((plan) => <td key={plan.id}>Included</td>)}
                  </tr>
                  <tr>
                    <th scope="row">SMS notifications</th>
                    {plans.data.map((plan) => <td key={plan.id}>Optional · no package-specific quota</td>)}
                  </tr>
                  <tr>
                    <th scope="row">Advertising budget</th>
                    {plans.data.map((plan) => <td key={plan.id}>Funded separately</td>)}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="pricing-table-footnote">“Not specified” means the current package catalogue does not define a separate allowance. SMS notifications depend on account preferences, a verified phone number and platform availability. Advertising funds are not part of the subscription price.</p>
          </section>
        )}

        <div className="pricing-separation-note">
          <CircleAlert size={17} aria-hidden="true" />
          <p><strong>Advertising budget is separate.</strong> Your plan covers Kaliza’s service and included production. Any money allocated to Meta advertising is funded separately.</p>
        </div>
      </section>
    </PublicLayout>
  );
}
function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <PublicLayout>
      <section className="auth-layout">
        <div className="auth-form">
          <Mascot />
          <h1>{title}</h1>
          <p className="auth-sub">{subtitle}</p>
          {children}
        </div>
      </section>
    </PublicLayout>
  );
}

function Field({
  label,
  type = "text",
  value,
  onChange,
  auto,
}: {
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  auto?: string;
}) {
  const id = label.toLowerCase().replace(/\W+/g, "-");
  return (
    <div className="form-group">
      <label className="form-label" htmlFor={id}>{label}</label>
      <input
        className="field"
        id={id}
        type={type}
        autoComplete={auto}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (authError) { setError("We couldn't sign you in. Check your email and password, then try again."); return; }
    await navigate({ to: "/" });
  };
  return (
    <AuthCard title="Welcome back" subtitle="Continue exploring your business intelligence.">
      <form onSubmit={submit}>
        <Field label="Email" type="email" auto="email" value={email} onChange={setEmail} />
        <Field label="Password" type="password" auto="current-password" value={password} onChange={setPassword} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button className="w-full" disabled={busy}>{busy ? "Signing in…" : "Log in"}</Button>
      </form>
      <p className="auth-links"><Link to="/forgot-password">Forgot your password?</Link><br/><br/>New to Kaliza? <Link to="/register">Create an account</Link></p>
    </AuthCard>
  );
}
export function Register() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("Enter your name to continue.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 8) return setError("Use at least 8 characters for your password.");
    if (!terms) return setError("You must accept the Terms and acknowledge the data policy.");
    setBusy(true);
    try {
      const created = await registerAccount({ data: {
        fullName: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        acceptedTerms: true,
        termsVersion: TERMS_VERSION,
        dataPolicyVersion: DATA_POLICY_VERSION,
      }});
      if (!created.ok) throw new Error(created.error);
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (signInError) throw new Error("Your account was created. Please sign in to continue.");
      const selectedPlan = new URLSearchParams(window.location.search).get("plan");
      window.location.assign(selectedPlan ? `/onboarding?plan=${encodeURIComponent(selectedPlan)}` : "/onboarding");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Account creation failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Start with business intelligence" subtitle="Create your Kaliza account and build the context behind better business decisions.">
      <form onSubmit={submit}>
        <Field label="Your name" auto="name" value={name} onChange={setName} />
        <Field label="Email" type="email" auto="email" value={email} onChange={setEmail} />
        <Field label="Password" type="password" auto="new-password" value={password} onChange={setPassword} />
        <label className="mb-5 flex gap-2 text-[11px] leading-5 text-muted-foreground">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
          <span>I accept the <Link to="/terms" className="text-primary underline">Terms and Conditions</Link> and acknowledge the data policy. {DATA_POLICY_SUMMARY}</span>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button className="w-full" disabled={busy}>{busy ? "Creating your account…" : "Create account"}</Button>
      </form>
      <p className="auth-links">Already have an account? <Link to="/login">Log in</Link></p>
    </AuthCard>
  );
}
export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: window.location.origin + "/reset-password",
    });
    setBusy(false);
    if (resetError) { setError("Password recovery could not be started. Check the email and try again."); return; }
    setSent(true);
  };
  return (
    <AuthCard title={sent ? "Check your inbox" : "Reset your password"} subtitle={sent ? "If an account exists for that address, Supabase has sent a secure recovery link." : "Enter the email address associated with your Kaliza account."}>
      {sent ? <Button className="w-full" asChild><Link to="/login">Return to login</Link></Button> : <form onSubmit={submit}>
        <Field label="Email" type="email" auto="email" value={email} onChange={setEmail}/>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button className="w-full" disabled={busy}>{busy ? "Sending…" : "Send recovery link"}</Button>
        <p className="auth-links"><Link to="/login">Back to login</Link></p>
      </form>}
    </AuthCard>
  );
}
export function Terms() {
  return (
    <PublicLayout>
      <section className="public-section">
        <h1>Terms and conditions</h1>
        <p className="response-meta mb-8">Effective 4 December 2026 · Version 2026-12-04</p>
        <div className="terms-content">
          <p>These terms govern your use of Kaliza, a business intelligence platform with AI-assisted research, strategy and execution capabilities. By creating an account, you agree to these terms and acknowledge the data policy described below.</p>
          <h2>1. The service</h2>
          <p>Kaliza helps businesses build business-specific context, access eligible shared intelligence, research markets, identify opportunities and make informed decisions. Available execution capabilities may include creating and managing authorized advertising operations. At launch, paid advertising execution is limited to supported Facebook and Instagram campaigns.</p>
          <h2>2. Your business information and shared intelligence</h2>
          <p>Information you provide and eligible business activity data may be processed to operate, maintain and improve Kaliza's shared intelligence network. This applies to Free and Paid accounts. Shared insights are generated from aggregated data and are made available according to the entitlements of your active subscription. Kaliza does not expose another business's private workspace, identity or raw conversations through shared insights.</p>
          <h2>3. AI and automated actions</h2>
          <p>AI-generated recommendations, forecasts, copy and strategies may be incomplete or incorrect. You remain responsible for reviewing content and approving consequential actions. Kaliza must obtain the required authorization before launching campaigns, changing campaign status or committing advertising funds.</p>
          <h2>4. Advertising funds, fees and subscriptions</h2>
          <p>Advertising deposits, management fees, campaign allocations, reservations and actual advertising expenditure are separate ledger items. The management fee is calculated from the funded advertising amount according to the current platform configuration, not from actual campaign spend. Advertising funds are not subscription revenue. Subscription and AI top-up purchases are billed separately under the prices shown at checkout.</p>
          <h2>5. Advertising outcomes</h2>
          <p>Kaliza does not guarantee reach, clicks, leads, sales, revenue or business results. Performance depends on platform delivery, audience response, budget, creative, destination experience and other factors outside Kaliza's control.</p>
          <h2>6. Third-party services</h2>
          <p>Some functionality depends on third-party providers, including Meta, payment processors, AI model providers and messaging services. Their availability, policies and service terms may affect the functionality of Kaliza.</p>
          <h2>7. Account security and acceptable use</h2>
          <p>You are responsible for protecting your credentials, providing accurate account information and using Kaliza lawfully. Do not use the platform for deceptive, unlawful, discriminatory or otherwise prohibited advertising activity.</p>
          <h2>8. Availability and changes</h2>
          <p>Features, plan entitlements, provider integrations and platform policies may change. We may suspend operations when needed to protect customers, funds, provider accounts or platform integrity.</p>
          <h2>9. Contact and legal review</h2>
          <p>These terms describe the current service model and should be reviewed by qualified legal counsel before public commercial launch. Any mandatory consumer rights under applicable law remain unaffected.</p>
        </div>
      </section>
    </PublicLayout>
  );
}
export const pageHead = (title: string, description: string) => ({
  meta: [
    { title: `${title} — Kaliza` },
    { name: "description", content: description },
    { property: "og:title", content: `${title} — Kaliza` },
    { property: "og:description", content: description },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ],
});
