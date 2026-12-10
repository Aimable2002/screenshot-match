import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight, ArrowUp, BadgeCheck, BellRing, Brain, Check, FileText, LineChart, Megaphone,
  MessageSquare, ShieldCheck, Sparkles, Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Mascot, mascotUrl } from "@/features/agent/brand";
import { PublicLayout } from "./public";

const prompts = [
  "Find my biggest growth opportunity this month",
  "Plan a Facebook & Instagram campaign for my café",
  "How are my ads performing, in plain words?",
  "What should we test next?",
];

const capabilities = [
  { icon: Brain, title: "Learns your business", text: "Kaliza remembers your products, prices, customers and goals, and reads the documents you share, so every answer fits your business." },
  { icon: Megaphone, title: "Plans & runs Meta ads", text: "From audience to creative to budget, Kaliza drafts Facebook and Instagram campaigns and launches only what you approve." },
  { icon: LineChart, title: "Explains performance", text: "Ask how campaigns are doing and get a clear answer with the numbers that matter, not a dashboard to decode." },
  { icon: Sparkles, title: "Finds opportunities", text: "Spots what is worth testing next and separates what is known from what still needs proof." },
  { icon: Wallet, title: "Transparent ad wallet", text: "Fund advertising by card. The marketing fee is shown up front, and every rand of allocation and spend is tracked." },
  { icon: BellRing, title: "Keeps you in the loop", text: "In-app and SMS updates when a campaign launches, pauses, or your balance needs attention." },
];

const steps = [
  { n: "01", title: "Tell Kaliza your goal", text: "“More weekday customers.” “Launch my new menu.” Start with a sentence — no setup wizard." },
  { n: "02", title: "Kaliza thinks it through", text: "It reviews your business memory, past results and market signals, then proposes a plan with its reasoning." },
  { n: "03", title: "You approve", text: "Budgets, audiences and creative are shown in full. Nothing launches and no money moves without your yes." },
  { n: "04", title: "It measures and learns", text: "Kaliza reports back, learns what worked, and suggests the next best step." },
];

export function Landing() {
  const navigate = useNavigate();
  const [goal, setGoal] = useState("");
  const start = (e?: FormEvent) => { e?.preventDefault(); void navigate({ to: "/register" }); };
  return (
    <PublicLayout>
      <section className="lp-hero">
        <div className="lp-hero-glow" aria-hidden />
        <Mascot className="lp-mascot" />
        <p className="lp-eyebrow"><span className="dot" /> Your AI Growth Partner</p>
        <h1>Growth you can simply <em>talk to.</em></h1>
        <p className="lp-sub">
          Kaliza is an AI growth agent for small businesses. Tell it what you want to achieve — it
          understands your business, plans the work, runs your ads once you approve, and learns from
          every result.
        </p>
        <form className="lp-composer" onSubmit={start}>
          <textarea aria-label="Tell Kaliza what you want to grow" rows={2} value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) start(e); }}
            placeholder="What would you like to grow?" />
          <div className="lp-composer-row">
            <span>Free to start · You approve every action</span>
            <Button type="submit" size="icon" className="send-button" aria-label="Start with Kaliza"><ArrowUp /></Button>
          </div>
        </form>
        <div className="lp-chips">
          {prompts.map((p) => <button key={p} type="button" onClick={() => setGoal(p)}>{p}</button>)}
        </div>
      </section>

      <section className="lp-demo-wrap" aria-label="Example conversation">
        <div className="lp-demo">
          <div className="lp-demo-bar"><span /><span /><span /><p>Kaliza · Bloom & Brew</p></div>
          <div className="lp-demo-body">
            <div className="lp-user">We're quiet on weekdays. Can you help bring more people in?</div>
            <div className="lp-agent">
              <div className="agent-message-head"><img src={mascotUrl} alt="" /><span>Kaliza</span></div>
              <p>Weekday visits are your clearest gap. I'd test a focused local campaign before raising the budget — here's the plan:</p>
              <div className="lp-card">
                <div className="lp-card-head"><Megaphone size={16} /><strong>Weekday coffee & flowers bundle</strong><span className="lp-tag">Draft</span></div>
                <dl>
                  <div><dt>Channel</dt><dd>Facebook & Instagram</dd></div>
                  <div><dt>Audience</dt><dd>Within 5 km, ages 25–45</dd></div>
                  <div><dt>Daily budget</dt><dd className="num">R150</dd></div>
                  <div><dt>Duration</dt><dd>14 days</dd></div>
                </dl>
                <div className="lp-card-actions"><span className="lp-btn-primary"><Check size={14} /> Approve & launch</span><span className="lp-btn-ghost">Adjust</span></div>
              </div>
              <p className="lp-note"><ShieldCheck size={13} /> Nothing launches and no funds are used until you approve.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-section">
        <p className="lp-kicker">Less software. More growth.</p>
        <h2>One agent instead of a stack of tools.</h2>
        <p className="lp-intro">Traditional platforms make you learn dashboards and decide alone. Kaliza turns a goal into understanding, a plan, and approved action — all in one conversation.</p>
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
        <p className="lp-kicker">How it works</p>
        <h2>From a sentence to a running campaign.</h2>
        <ol className="lp-steps">
          {steps.map((s) => (
            <li key={s.n}><span className="lp-step-n">{s.n}</span><h3>{s.title}</h3><p>{s.text}</p></li>
          ))}
        </ol>
      </section>

      <section className="lp-section">
        <div className="lp-trust">
          <div>
            <p className="lp-kicker">Built on trust</p>
            <h2>An agent that asks before it acts.</h2>
            <p className="lp-intro">Kaliza does the thinking and the busywork, but you stay in charge of every decision that costs money or speaks for your brand.</p>
          </div>
          <ul>
            <li><BadgeCheck size={18} /><span><strong>Approval before every launch.</strong> See the budget, audience and creative first.</span></li>
            <li><Wallet size={18} /><span><strong>Clear money.</strong> Advertising funds are kept separate from your plan, with the fee shown before you pay.</span></li>
            <li><FileText size={18} /><span><strong>Your data stays yours.</strong> Business memory is private to your workspace.</span></li>
            <li><MessageSquare size={18} /><span><strong>Plain-language answers.</strong> Every recommendation comes with its reasoning.</span></li>
          </ul>
        </div>
      </section>

      <section className="lp-cta">
        <Mascot className="lp-mascot" />
        <h2>What will you grow next?</h2>
        <p>Set up your business in minutes and start the conversation.</p>
        <div className="lp-cta-actions">
          <Button size="lg" asChild><Link to="/register">Start growing <ArrowRight /></Link></Button>
          <Button size="lg" variant="outline" asChild><Link to="/pricing">See pricing</Link></Button>
        </div>
      </section>
    </PublicLayout>
  );
}
