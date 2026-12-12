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
import { registerAccount } from "@/lib/auth.functions";
import { DATA_POLICY_VERSION, DATA_POLICY_SUMMARY, TERMS_VERSION } from "@/lib/data-policy";
export function PublicLayout({ children }: { children: ReactNode }) {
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
          <Link to="/login">Log in</Link>
          <Button size="sm" asChild>
            <Link to="/register">Explore intelligence</Link>
          </Button>
        </div>
      </nav>
      {children}
      <footer className="public-footer">
        <span>© 2026 Kaliza · Business intelligence for growth</span>
        <span className="flex gap-4">
          <Link to="/terms">Terms</Link>
          <Link to="/how-it-works">How it works</Link>
          <Link to="/">Workspace preview</Link>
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

  const money = (plan: NonNullable<typeof plans.data>[number]) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: plan.currency,
      maximumFractionDigits: plan.currency_precision,
    }).format(Number(plan.price_minor) / Math.pow(10, plan.currency_precision));

  const packageFeatures = (plan: NonNullable<typeof plans.data>[number]) =>
    productionFeatures(plan).filter((feature) =>
      !feature.includes("AI-generated images per month")
      && !feature.includes("AI-generated videos per month")
      && feature !== "No included video production"
      && !/^\d+-second videos/.test(feature),
    );


  return (
    <PublicLayout>
      <main className="pricing-experience">
        <section className="pricing-hero">
          <div className="pricing-hero-inner">
            <div className="pricing-hero-copy">
              <p className="pricing-eyebrow"><span /> Kaliza marketing plans</p>
              <h1>Build momentum.<br /><em>We’ll run the marketing.</em></h1>
              <p className="pricing-hero-description">
                Strategy, creative production and campaign intelligence in one managed marketing operation. Choose the level of output and support your business needs.
              </p>
              <div className="pricing-hero-actions">
                <a className="pricing-hero-link" href="#packages">Explore packages <ArrowRight size={17} /></a>
                <span>Simple monthly pricing · No annual lock-in</span>
              </div>
            </div>
            <aside className="pricing-hero-aside" aria-label="What every Kaliza plan brings together">
              <p className="pricing-aside-label">One connected marketing operation</p>
              <div className="pricing-orbit">
                <div className="pricing-orbit-center"><span>K</span><strong>Kaliza</strong><small>AI marketing partner</small></div>
                <div className="pricing-orbit-item orbit-research"><span>01</span><strong>Research</strong></div>
                <div className="pricing-orbit-item orbit-strategy"><span>02</span><strong>Strategy</strong></div>
                <div className="pricing-orbit-item orbit-creative"><span>03</span><strong>Creative</strong></div>
                <div className="pricing-orbit-item orbit-learning"><span>04</span><strong>Learning</strong></div>
              </div>
              <p className="pricing-aside-foot">A continuous cycle — not a collection of disconnected tools.</p>
            </aside>
          </div>
          <div className="pricing-hero-bottom">
            <span>01 / Find the right capacity</span>
            <span>Research <i /> Strategy <i /> Production <i /> Optimization</span>
          </div>
        </section>

        <section className="pricing-plans-section" id="packages">
          <div className="pricing-section-heading">
            <div>
              <p className="pricing-section-kicker">Monthly packages</p>
              <h2>Choose your level of momentum.</h2>
              <p>Every step up increases the amount of work Kaliza can take on for your business.</p>
            </div>
            <div className="pricing-billing-note"><span className="pricing-live-dot" /> Live package catalogue</div>
          </div>

          {plans.isLoading && <p className="pricing-state" role="status">Loading available packages…</p>}
          {plans.error && <p className="pricing-error" role="alert">{plans.error.message}</p>}
          {!plans.isLoading && !plans.error && !plans.data?.length && (
            <p className="pricing-state">No subscription packages are currently available. Please check back soon.</p>
          )}

          {!!plans.data?.length && (
            <div className="pricing-plan-grid">
              {plans.data.map((plan, index) => {
                const features = packageFeatures(plan);
                const imageRange = plan.image_commitment_max == null
                  ? "Configured"
                  : `${plan.image_commitment_min ?? 0}–${plan.image_commitment_max}`;
                const videoCount = Number(plan.video_commitment_max ?? 0);
                const videoSpec = videoCount > 0 && plan.entitlements?.["video_duration_seconds"]
                  ? `${plan.entitlements["video_duration_seconds"]} sec · ${plan.entitlements["video_resolution"] ?? "HD"} · ${plan.entitlements["video_sound"] === true ? "sound" : "no sound"}`
                  : null;
                const featured = plan.code === "growth_2026";

                return (
                  <Card className={`pricing-plan-card ${featured ? "is-featured" : ""}`} key={plan.id}>
                    <div className="pricing-card-topline">
                      <span className="pricing-plan-index">0{index + 1}</span>
                      {featured ? <Badge className="pricing-featured-badge">A strong place to start</Badge> : <span className="pricing-monthly-label">MONTHLY</span>}
                    </div>
                    <div className="pricing-plan-title">
                      <h3>{plan.name}</h3>
                      <p>{plan.description}</p>
                    </div>
                    <div className="pricing-plan-price">
                      <strong>{money(plan)}</strong><span>/ month</span>
                    </div>
                    <div className="pricing-output">
                      <div className="pricing-output-item">
                        <span className="pricing-output-icon"><ImageIcon size={16} /></span>
                        <div><strong>{imageRange}</strong><small>images / month</small></div>
                      </div>
                      <div className="pricing-output-item">
                        <span className="pricing-output-icon"><Film size={16} /></span>
                        <div><strong>{videoCount > 0 ? videoCount : "—"}</strong><small>{videoCount > 0 ? "videos / month" : "no included video"}</small></div>
                      </div>
                    </div>
                    {videoSpec && <p className="pricing-video-detail">Video format: {videoSpec}</p>}
                    <a className={`pricing-plan-cta ${featured ? "primary" : ""}`} href={`/register?plan=${encodeURIComponent(plan.id)}`}>
                      Choose {plan.name} <ArrowRight size={16} />
                    </a>
                    <div className="pricing-card-includes">
                      <p>WHAT’S INCLUDED</p>
                      <ul>
                        {features.slice(0, 3).map((feature) => (
                          <li key={feature}><Check size={15} /><span>{feature}</span></li>
                        ))}
                      </ul>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          <div className="pricing-budget-note">
            <span className="pricing-budget-icon"><CircleAlert size={18} /></span>
            <p><strong>Advertising budget is separate from your package.</strong> Your monthly price covers Kaliza’s service and the production commitment shown above. Any money allocated to Meta advertising is funded separately.</p>
          </div>
        </section>

        {!!plans.data?.length && (
          <section className="pricing-compare-section">
            <div className="pricing-compare-heading">
              <div><p className="pricing-section-kicker">Side-by-side</p><h2>See what changes as you scale.</h2></div>
              <p>Compare the production commitments and operating capabilities included in each package.</p>
            </div>
            <div className="pricing-table-scroll" role="region" aria-label="Package comparison" tabIndex={0}>
              <table className="pricing-comparison-table">
                <thead>
                  <tr><th scope="col">PACKAGE DETAILS</th>
                    {plans.data.map((plan) => <th scope="col" key={plan.id}><span>{plan.name}</span><strong>{money(plan)}</strong></th>)}
                  </tr>
                </thead>
                <tbody>
                  <tr className="pricing-table-group"><th colSpan={plans.data.length + 1}>Creative production</th></tr>
                  <tr><th scope="row">AI images / month</th>
                    {plans.data.map((plan) => <td key={plan.id}>{plan.image_commitment_max == null ? "—" : `${plan.image_commitment_min ?? 0}–${plan.image_commitment_max}`}</td>)}
                  </tr>
                  <tr><th scope="row">AI videos / month</th>
                    {plans.data.map((plan) => <td key={plan.id}>{Number(plan.video_commitment_max ?? 0) || "—"}</td>)}
                  </tr>
                  <tr><th scope="row">Video format</th>
                    {plans.data.map((plan) => <td key={plan.id}>{Number(plan.video_commitment_max ?? 0) > 0 && plan.entitlements?.["video_duration_seconds"] ? `${plan.entitlements["video_duration_seconds"]}s · ${plan.entitlements["video_resolution"] ?? "HD"} · sound` : "—"}</td>)}
                  </tr>
                  <tr className="pricing-table-group"><th colSpan={plans.data.length + 1}>Marketing operation</th></tr>
                  <tr><th scope="row">AI operating capacity</th>
                    {plans.data.map((plan) => <td key={plan.id}>{String(plan.entitlements?.["ai_operating_capacity"] ?? "—")}</td>)}
                  </tr>
                  <tr><th scope="row">Connected social accounts</th>
                    {plans.data.map((plan) => <td key={plan.id}>{plan.entitlements?.["connected_account_allowance"] == null ? "Not specified" : String(plan.entitlements["connected_account_allowance"])}</td>)}
                  </tr>
                  <tr className="pricing-capabilities-row"><th scope="row">Included capabilities</th>
                    {plans.data.map((plan) => {
                      const capabilities = Array.isArray(plan.entitlements?.["features"])
                        ? plan.entitlements["features"].filter((feature): feature is string => typeof feature === "string")
                        : [];
                      return <td key={plan.id}><ul>{capabilities.map((feature) => <li key={feature}>{feature}</li>)}</ul></td>;
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="pricing-compare-footnote">Package details are loaded from Kaliza’s active plan catalogue. Availability and entitlements are subject to the package selected at checkout.</p>
          </section>
        )}

        <section className="pricing-bottom-cta">
          <div><p className="pricing-section-kicker">Ready when you are</p><h2>Put your marketing in motion.</h2><p>Start with the capacity that makes sense today. Move up as your operation grows.</p></div>
          <a href="/register">Create your Kaliza account <ArrowRight size={17} /></a>
        </section>
      </main>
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
