import { Link } from "@tanstack/react-router";
import { ArrowRight, BadgeCheck, Brain, Compass, FileText, Lightbulb, Network, Search, ShieldCheck, Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/features/agent/brand";
import { PublicLayout } from "./public";

const capabilities = [
  { icon: Brain, title: "Understand what you are working on", text: "Build context around an idea, project or business from the information, goals and activity you choose to share." },
  { icon: Network, title: "Learn from shared intelligence", text: "Access eligible insights derived from aggregated business signals, without exposing another business's private workspace or raw conversations." },
  { icon: Search, title: "Explore your market", text: "Research customers, competitors, market conditions and questions that matter to your next decision." },
  { icon: Compass, title: "Discover opportunities", text: "Connect your questions and context with market evidence to identify possibilities worth investigating and testing." },
  { icon: Lightbulb, title: "Turn insight into strategy", text: "Compare options, understand trade-offs and develop practical next steps with clear reasoning." },
  { icon: Activity, title: "Act, measure and learn", text: "Use approved capabilities, such as advertising operations for eligible businesses, to test decisions, observe real activity and improve future recommendations." },
];
const steps = [
  { n: "01", title: "Start with your context", text: "Bring an idea, a problem, a project or an existing business. Add details naturally as your thinking develops." },
  { n: "02", title: "Connect the intelligence", text: "Kaliza uses your idea, project or business context, available market research and eligible shared insights to investigate what matters." },
  { n: "03", title: "Understand your options", text: "Get findings, opportunities and recommendations with the reasoning, evidence and uncertainty made clear." },
  { n: "04", title: "Put decisions to work", text: "Choose an available capability, authorize consequential actions, and use observed results as new evidence." },
];

export function Landing() {
  return (
    <PublicLayout>
      <section className="lp-hero">
        <div className="lp-hero-glow" aria-hidden />
        <Mascot className="lp-mascot" />
        <p className="lp-eyebrow"><span className="dot" /> Intelligence for ideas, projects and businesses</p>
        <h1>Turn what you are thinking about into <em>informed action.</em></h1>
        <p className="lp-sub">
          Whether you have a question, an idea, a project or an established business, Kaliza connects your context with market research and shared intelligence to help you understand possibilities, evaluate evidence and make better-informed decisions.
        </p>
        <div className="lp-cta-actions">
          <Button size="lg" asChild><Link to="/register">Start exploring with Kaliza <ArrowRight /></Link></Button>
          <Button size="lg" variant="outline" asChild><Link to="/how-it-works">See how it works</Link></Button>
        </div>
        <p className="lp-intro">Ideas · Projects · Businesses · Research · Evidence · Action · Learning</p>
      </section>

      <section className="lp-demo-wrap" aria-label="Illustrative intelligence example">
        <div className="lp-demo">
          <div className="lp-demo-bar"><span /><span /><span /><p>Kaliza · Intelligence workspace</p></div>
          <div className="lp-demo-body">
            <div className="lp-user">Help me understand whether this problem is worth solving.</div>
            <div className="lp-agent">
              <div className="agent-message-head"><span>Kaliza</span></div>
              <p>We can explore who experiences this problem, what alternatives already exist and what evidence would validate an idea. I’ll separate verified findings from assumptions.</p>
              <div className="lp-card">
                <div className="lp-card-head"><Brain size={16} /><strong>Opportunity research brief</strong><span className="lp-tag">Illustrative</span></div>
                <dl>
                  <div><dt>Problem and idea context</dt><dd>The people affected, needs and goals</dd></div>
                  <div><dt>Market view</dt><dd>Demand, competitors and signals</dd></div>
                  <div><dt>Research signals</dt><dd>Relevant evidence and shared insights, where available</dd></div>
                  <div><dt>Decision support</dt><dd>Options, evidence and next tests</dd></div>
                </dl>
                <div className="lp-card-actions"><span className="lp-btn-primary"><Lightbulb size={14} /> Explore an opportunity</span><span className="lp-btn-ghost">Review evidence</span></div>
              </div>
              <p className="lp-note"><ShieldCheck size={13} /> Findings distinguish available evidence from hypotheses that still need validation.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-section">
        <p className="lp-kicker">The intelligence layer</p>
        <h2>More than information. Context you can use.</h2>
        <p className="lp-intro">Kaliza connects your goals, constraints and what is already known with wider market understanding, then helps turn that context into decisions and measurable activity.</p>
        <div className="lp-grid">
          {capabilities.map(({ icon: Icon, title, text }) => (
            <article key={title} className="lp-feature">
              <span className="lp-feature-icon"><Icon size={18} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="lp-section lp-steps-section">
        <p className="lp-kicker">How Kaliza works</p>
        <h2>From first question to informed action.</h2>
        <ol className="lp-steps">
          {steps.map((s) => (
            <li key={s.n}><span className="lp-step-n">{s.n}</span><h3>{s.title}</h3><p>{s.text}</p></li>
          ))}
        </ol>
      </section>

      <section className="lp-section">
        <div className="lp-trust">
          <div>
            <p className="lp-kicker">Intelligence you can evaluate</p>
            <h2>Know what the insight is based on.</h2>
            <p className="lp-intro">Useful intelligence should explain its evidence, acknowledge uncertainty and keep you in control of consequential decisions.</p>
          </div>
          <ul>
            <li><BadgeCheck size={18} /><span><strong>Evidence and reasoning.</strong> Understand why a finding or recommendation was made.</span></li>
            <li><Network size={18} /><span><strong>Protected shared insights.</strong> Shared intelligence is based on eligible aggregated signals, not another business's private workspace or raw conversations.</span></li>
            <li><FileText size={18} /><span><strong>Your workspace context.</strong> Your idea, project and business knowledge remains scoped to your workspace.</span></li>
            <li><ShieldCheck size={18} /><span><strong>You stay in control.</strong> Review recommendations and authorize consequential external actions.</span></li>
          </ul>
        </div>
      </section>

      <section className="lp-cta">
        <Mascot className="lp-mascot" />
        <h2>Make your next decision with more context.</h2>
        <p>Start with what you have today. Kaliza can help you explore what comes next.</p>
        <div className="lp-cta-actions">
          <Button size="lg" asChild><Link to="/register">Get started <ArrowRight /></Link></Button>
          <Button size="lg" variant="outline" asChild><Link to="/pricing">See pricing</Link></Button>
        </div>
      </section>
    </PublicLayout>
  );
}
