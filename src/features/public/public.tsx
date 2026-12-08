import { useState, type FormEvent, type ReactNode } from "react";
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
import { mockProfileService } from "@/features/agent/profile";
import { plans } from "@/features/agent/mock-data";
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
              Observation: weekday footfall is 32% lower.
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
  const [selected, setSelected] = useState("Growth");
  return (
    <PublicLayout>
      <section className="public-section">
        <h1>Choose your growth pace.</h1>
        <p className="section-intro">
          Simple monthly plans. Advertising funds are separate. Prototype pricing in South African
          rand; no payment will be taken.
        </p>
        <div className="public-grid">
          {plans.map((p) => (
            <article
              className={`pricing-card ${selected === p.name ? "featured" : ""}`}
              key={p.name}
            >
              <h3>{p.name}</h3>
              <p className="response-meta mt-2">{p.description}</p>
              <div className="price">
                R{p.price}
                <span> / month</span>
              </div>
              <Button
                className="w-full"
                variant={selected === p.name ? "default" : "outline"}
                onClick={() => setSelected(p.name)}
              >
                {selected === p.name ? "Selected plan" : `Choose ${p.name}`}
              </Button>
              <ul>
                {p.features.map((f) => (
                  <li key={f}>
                    <Check size={14} className="text-primary" />
                    {f}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <div className="notice max-w-xl">
          <CircleAlert size={13} />
          {selected} selected for this prototype. Continue to registration to create a sample
          account.
        </div>
        <Button asChild>
          <Link to="/register">Continue with {selected}</Link>
        </Button>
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
      <label className="form-label" htmlFor={id}>
        {label}
      </label>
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
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 8) {
      setError("Enter a valid email and a password with at least 8 characters.");
      return;
    }
    setBusy(true);
    setTimeout(() => void navigate({ to: "/" }), 700);
  };
  return (
    <AuthCard title="Welcome back" subtitle="Let’s pick up where your growth left off.">
      <form onSubmit={submit}>
        <Field label="Email" type="email" auto="email" value={email} onChange={setEmail} />
        <Field
          label="Password"
          type="password"
          auto="current-password"
          value={password}
          onChange={setPassword}
        />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Button className="w-full" disabled={busy}>
          {busy ? "Opening your workspace…" : "Log in"}
        </Button>
      </form>
      <p className="auth-links">
        <Link to="/forgot-password">Forgot your password?</Link>
        <br />
        <br />
        New to Kaliza? <Link to="/register">Create an account</Link>
      </p>
      <p className="response-meta text-center mt-5">
        Prototype sign-in · no real account is created.
      </p>
    </AuthCard>
  );
}
export function Register() {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [business, setBusiness] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !business.trim())
      return setError("Please add your name and business name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Please enter a valid email.");
    if (password.length < 8) return setError("Use at least 8 characters for your password.");
    if (!terms) return setError("Please accept the terms to continue.");
    setError("");
    mockProfileService.update({ name: name.trim(), email, businessName: business.trim() });
    setDone(true);
  };
  if (done)
    return (
      <AuthCard
        title="Your growth journey starts here."
        subtitle={`Welcome, ${name}. Your sample ${business} profile is ready.`}
      >
        <Button className="w-full" onClick={() => void navigate({ to: "/" })}>
          Open my workspace <ArrowRight />
        </Button>
        <p className="response-meta text-center mt-5">
          Prototype only · no confirmation email was sent.
        </p>
      </AuthCard>
    );
  return (
    <AuthCard
      title="Meet your growth partner"
      subtitle="Create your account and tell us about your business."
    >
      <form onSubmit={submit}>
        <Field label="Display name" auto="name" value={name} onChange={setName} />
        <Field label="Business name" auto="organization" value={business} onChange={setBusiness} />
        <Field label="Email" type="email" auto="email" value={email} onChange={setEmail} />
        <Field
          label="Password"
          type="password"
          auto="new-password"
          value={password}
          onChange={setPassword}
        />
        <label className="flex gap-2 text-[11px] text-muted-foreground mb-5">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />I
          agree to the{" "}
          <Link to="/terms" className="text-primary">
            terms and conditions
          </Link>
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Button className="w-full">Create account</Button>
      </form>
      <p className="auth-links">
        Already have an account? <Link to="/login">Log in</Link>
      </p>
    </AuthCard>
  );
}
export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  return (
    <AuthCard
      title={sent ? "Check your inbox" : "Reset your password"}
      subtitle={
        sent
          ? `In a live product, recovery instructions would be sent to ${email}.`
          : "Enter your email and we’ll help you get back in."
      }
    >
      {sent ? (
        <>
          <div className="notice">
            <CircleAlert size={13} />
            Prototype only. No email was sent.
          </div>
          <Button className="w-full" asChild>
            <Link to="/login">Return to login</Link>
          </Button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^\S+@\S+\.\S+$/.test(email)) setError("Please enter a valid email.");
            else setSent(true);
          }}
        >
          <Field label="Email" type="email" auto="email" value={email} onChange={setEmail} />
          {error && <p className="form-error">{error}</p>}
          <Button className="w-full">Send recovery instructions</Button>
          <p className="auth-links">
            <Link to="/login">Back to login</Link>
          </p>
        </form>
      )}
    </AuthCard>
  );
}
export function Terms() {
  return (
    <PublicLayout>
      <section className="public-section">
        <h1>Terms and conditions</h1>
        <p className="response-meta mb-8">Prototype terms · Last updated 8 December 2026</p>
        <div className="terms-content">
          <p>
            These sample terms describe the intended Kaliza experience and are not legal advice or
            an executable agreement.
          </p>
          <h2>1. The service</h2>
          <p>
            Kaliza is designed as an AI Growth Platform that helps businesses understand
            opportunities, plan work and execute actions they authorize.
          </p>
          <h2>2. Your decisions</h2>
          <p>
            You remain responsible for decisions, approvals, budgets and content. Kaliza should
            request confirmation before consequential actions.
          </p>
          <h2>3. Advertising and funds</h2>
          <p>
            Advertising spend, fees and campaign outcomes are not guaranteed. This prototype does
            not process payments or launch advertisements.
          </p>
          <h2>4. Business information</h2>
          <p>
            Information you share would be used to provide and improve your growth experience, with
            appropriate privacy and security controls.
          </p>
          <h2>5. Prototype limitations</h2>
          <p>
            All AI responses, performance figures, voice states, account details and integrations in
            this preview are simulated.
          </p>
        </div>
        <Button variant="outline" className="mt-10" asChild>
          <Link to="/register">
            <MessageSquare />
            Return to registration
          </Link>
        </Button>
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
