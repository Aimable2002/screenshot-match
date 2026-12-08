import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  CircleAlert,
  MessageSquare,
  Search,
  Sparkles,
  Target,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Brand, Mascot, creativeUrl } from "@/features/agent/brand";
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
            <Link to="/register">Start growing</Link>
          </Button>
        </div>
      </nav>
      {children}
      <footer className="public-footer">
        <span>© 2026 Kaliza · Your AI Growth Partner</span>
        <span className="flex gap-4">
          <Link to="/terms">Terms</Link>
          <Link to="/how-it-works">How it works</Link>
          <Link to="/">Workspace preview</Link>
        </span>
      </footer>
    </div>
  );
}
export function Landing() {
  return (
    <PublicLayout>
      <section className="public-hero">
        <img src={creativeUrl} alt="A sunlit coffee and flower shop" />
        <div className="hero-content">
          <p className="eyebrow">AI Growth Platform</p>
          <h1>Your AI Growth Partner.</h1>
          <h2>Less software. More growth.</h2>
          <p>
            Tell Kaliza what you want to achieve. Kaliza understands your business, figures out what
            needs to be done, helps you decide, and carries out the work you authorize.
          </p>
          <div className="hero-actions">
            <Button size="lg" variant="secondary" asChild>
              <Link to="/register">
                Start growing <ArrowRight />
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="bg-transparent text-primary-foreground border-primary-foreground hover:bg-primary-foreground hover:text-primary"
              asChild
            >
              <Link to="/">Try the workspace</Link>
            </Button>
          </div>
        </div>
      </section>
      <section className="public-section">
        <h2>Stop operating tools. Start delegating growth.</h2>
        <p className="section-intro">
          Traditional platforms ask you to learn dashboards, connect data, and decide what to do.
          Kaliza turns goals into understanding, plans, and approved action — all in one
          conversation.
        </p>
        <div className="public-grid">
          {[
            {
              i: Search,
              t: "Understand",
              d: "Kaliza builds context around your business, customers and market, then turns information into insight.",
            },
            {
              i: Sparkles,
              t: "Discover",
              d: "Find opportunities with transparent evidence — clearly separating what is known from what should be tested.",
            },
            {
              i: Target,
              t: "Act together",
              d: "Plan campaigns and creative conversationally, then review every detail before anything is approved.",
            },
          ].map((x) => (
            <article className="public-feature" key={x.t}>
              <x.i className="text-primary" />
              <h3>{x.t}</h3>
              <p>{x.d}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="public-section pt-0">
        <div className="grid md:grid-cols-2 gap-12 items-center">
          <div>
            <h2>One conversation. Every next step.</h2>
            <p className="section-intro">
              Ask how campaigns are performing, request a strategy, or create an advertisement.
              Kaliza chooses the right report, plan, preview or approval moment — then learns from
              every result.
            </p>
            <Button asChild>
              <Link to="/how-it-works">See how it works</Link>
            </Button>
          </div>
          <div className="response-card">
            <div className="agent-message-head">
              <Mascot className="h-7 w-7" />
              <span>Kaliza</span>
            </div>
            <p className="agent-text">
              Your weekday visits are an opportunity worth testing. I’d start with a focused, local
              experiment before increasing your budget.
            </p>
            <div className="evidence mt-4">
              We can compare weekday and weekend demand using your verified campaign and business data, then test a focused response.
              <br />
              Hypothesis: a coffee-and-flowers bundle could close the gap.
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
export function HowItWorks() {
  const steps = [
    [
      "Share what you want",
      "Start with a goal, a question, or a challenge. There’s no dashboard to learn.",
    ],
    [
      "Kaliza understands",
      "Your agent considers business knowledge, performance history and market context.",
    ],
    [
      "Decide together",
      "Kaliza proposes strategies, experiments, budgets and creative, and explains its reasoning.",
    ],
    [
      "Authorize and learn",
      "You approve important actions. Kaliza measures results, learns, and suggests what comes next.",
    ],
  ];
  return (
    <PublicLayout>
      <section className="public-section">
        <h1>Growth, in conversation.</h1>
        <p className="section-intro">
          Kaliza is an intelligent system that connects understanding, strategy, execution and
          learning — so you can focus on your next decision.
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
            Meet your growth partner <ArrowRight />
          </Link>
        </Button>
      </section>
    </PublicLayout>
  );
}
export function Pricing() {
  const plans = useQuery({
    queryKey: ["public-subscription-plans"],
    queryFn: async () => {
      const { data, error } = await supabase.from("subscription_plans")
        .select("id,name,description,price_minor,currency,currency_precision,billing_period,included_credits,entitlements")
        .eq("active", true).order("sort_order");
      if (error) throw new Error("Plans are temporarily unavailable.");
      return data ?? [];
    },
    staleTime: 5 * 60 * 1000,
  });
  return (
    <PublicLayout>
      <section className="public-section">
        <h1>Choose your growth pace.</h1>
        <p className="section-intro">Choose an active Kaliza subscription. Advertising funds are separate from your plan.</p>
        {plans.isLoading && <p className="response-meta">Loading available plans…</p>}
        {plans.error && <p className="form-error" role="alert">{plans.error.message}</p>}
        {!plans.isLoading && !plans.error && !plans.data?.length && <p className="response-meta">No subscription plans are currently available. Please check back soon.</p>}
        <div className="public-grid">
          {(plans.data ?? []).map((p) => (
            <article className="pricing-card" key={p.id}>
              <h3>{p.name}</h3>
              <p className="response-meta mt-2">{p.description}</p>
              <div className="price">{new Intl.NumberFormat(undefined,{style:"currency",currency:p.currency,maximumFractionDigits:p.currency_precision}).format(Number(p.price_minor)/Math.pow(10,p.currency_precision))}<span> / {p.billing_period}</span></div>
              <p className="response-meta mt-2">{p.included_credits} included AI credits</p>
              <Button className="w-full" asChild><Link to="/register">Choose {p.name}</Link></Button>
              <ul>
                {Number(p.price_minor)>0 && <li><Check size={14} className="text-primary"/>Paid subscription</li>}
                {Boolean((p.entitlements as Record<string,unknown>|null)?.["shared_intelligence"]) && <li><Check size={14} className="text-primary"/>Shared intelligence access</li>}
                <li><Check size={14} className="text-primary"/>Business-specific AI growth support</li>
              </ul>
            </article>
          ))}
        </div>
        <div className="notice max-w-xl">Advertising allocations and campaign expenditure are separate from subscription charges.</div>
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
    <AuthCard title="Welcome back" subtitle="Let’s pick up where your growth left off.">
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
  const navigate = useNavigate();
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
      await navigate({ to: "/onboarding" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Account creation failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Meet your growth partner" subtitle="Create your Kaliza account and start building your business context.">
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
          <p>These terms govern your use of Kaliza, an AI-powered growth platform. By creating an account, you agree to these terms and acknowledge the data policy described below.</p>
          <h2>1. The service</h2>
          <p>Kaliza helps businesses understand growth opportunities, plan marketing activity, create advertising materials and manage authorized advertising operations. At launch, paid advertising execution is limited to supported Facebook and Instagram campaigns.</p>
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
