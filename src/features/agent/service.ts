import { businesses, campaigns, conversations, opportunities, trends } from "./mock-data";
import { currentWallet, financeSnapshot } from "@/features/finance/store";
import type { CampaignDraft, Message } from "./models";
export const money = (value: number) =>
  `R${value.toLocaleString("en-ZA", { maximumFractionDigits: 0 })}`;
export const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
export const mockAgentService = {
  getBusinesses: () => businesses,
  getCampaigns: () => campaigns.map((c) => ({ ...c })),
  getConversations: () =>
    conversations.map((c) => ({ ...c, messages: c.messages.map((m) => ({ ...m })) })),
  getOpportunities: () => opportunities,
  getTrends: () => trends,
  getWallet: currentWallet,
  getTransactions: () =>
    financeSnapshot().payments.map((p) => ({
      id: p.id,
      title: p.kind,
      date: p.date,
      amount: p.amount,
      type: p.status,
    })),
  async reply(text: string, businessId: string): Promise<Omit<Message, "id" | "role">> {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const prompt = text.toLowerCase();
    const business = businesses.find((b) => b.id === businessId) ?? businesses[0];
    if (/error|retry test/.test(prompt))
      throw new Error("The demo response was interrupted. Please try again.");
    if (/creat|new ad|launch|advert|promot/.test(prompt) && !/perform|spend/.test(prompt))
      return {
        text: "Let’s create a thoughtful campaign together. I’ll ask for one detail at a time, then put everything into a proposal for you to review. What is your main objective?",
        kind: "create",
      };
    if (/perform|metric|report|results|click|how.*ads/.test(prompt))
      return {
        text: "Your campaigns are building steady momentum. The morning coffee campaign is reaching the most people, while click costs are consistent. Here’s the full picture from your sample data.",
        kind: "performance",
      };
    if (/wallet|budget|money|fund|balance|spend/.test(prompt))
      return {
        text: `You have ${money(currentWallet().available)} available for new campaign allocations. ${money(currentWallet().reserved)} is reserved, and ${money(currentWallet().pending)} is pending return. Here’s your sample wallet breakdown.`,
        kind: "wallet",
      };
    if (/campaign|pause/.test(prompt))
      return {
        text: "Here are your three sample campaigns. Two are active and one is paused. You can review their results or change a campaign’s demo status below.",
        kind: "campaigns",
      };
    if (/experiment|plan/.test(prompt))
      return {
        text: "Let’s learn before we scale. Here’s a focused experiment with a clear hypothesis, a modest sample budget, and a measurable success signal.",
        kind: "experiment",
        detail: "o1",
      };
    if (/grow|opportunit|customer|strategy|goal/.test(prompt))
      return {
        text: `For ${business?.name ?? "your business"}, I’d focus on small, evidence-led experiments. These opportunities separate observations in the sample data from ideas we still need to test.`,
        kind: "opportunities",
      };
    return {
      text: `Let’s make that actionable for ${business?.name ?? "your business"}. Based on your business context, we can explore growth opportunities, review campaigns, create an advertisement, or analyze your results. What outcome would you like to focus on first?`,
      kind: "text",
    };
  },
};
export const draftSteps: { key: keyof CampaignDraft; question: string; options: string[] }[] = [
  {
    key: "objective",
    question: "What is your main objective?",
    options: ["More store visits", "Website traffic", "More sales"],
  },
  {
    key: "market",
    question: "Which market would you like to reach?",
    options: ["Within 5 km of Cape Town", "Greater Cape Town", "South Africa"],
  },
  {
    key: "budget",
    question: "What total advertising budget should we plan around?",
    options: ["R500 over 7 days", "R1,500 over 14 days", "R3,000 over 30 days"],
  },
  {
    key: "destination",
    question: "Where should interested customers go?",
    options: ["Store location", "Business website", "WhatsApp conversation"],
  },
  {
    key: "creative",
    question: "Which creative format would you like?",
    options: ["Coffee & flowers image", "Short video concept"],
  },
  {
    key: "headline",
    question: "What headline should we use?",
    options: [
      "Your morning, made better.",
      "A little coffee. A little bloom.",
      "Make time for something lovely.",
    ],
  },
  {
    key: "copy",
    question: "What should the advertisement say?",
    options: [
      "Specialty coffee, fresh flowers, and a moment just for you. Visit Bloom & Brew this week.",
      "Bring a friend. Find your favorite coffee. Leave with a little bloom.",
    ],
  },
  {
    key: "audience",
    question: "Who should we focus on?",
    options: [
      "Local coffee lovers, ages 25–45",
      "Weekday commuters, ages 25–50",
      "Flower & lifestyle lovers, ages 25–45",
    ],
  },
];
export const emptyDraft = (): CampaignDraft => ({
  objective: "",
  market: "",
  budget: "",
  destination: "",
  creative: "",
  headline: "",
  copy: "",
  audience: "",
});
export function nextDraftStep(draft: CampaignDraft) {
  return draftSteps.find((step) => !draft[step.key]);
}
export function validateDraftAnswer(key: keyof CampaignDraft, answer: string) {
  if (!answer.trim()) return "Please add a detail to continue.";
  if (key === "budget") {
    const value = Number(answer.replace(/,/g, "").match(/\d+(?:\.\d+)?/)?.[0]);
    if (!Number.isFinite(value) || value <= 0)
      return "Please enter a positive budget, such as R500 over 7 days.";
  }
  return null;
}
export function approvePrototypeCampaign(draft: CampaignDraft) {
  if (nextDraftStep(draft))
    return {
      approved: false,
      launched: false,
      charged: 0,
      message: "Complete the proposal before approving it.",
    };
  return {
    approved: true,
    launched: false,
    charged: 0,
    message:
      "Proposal approved in the prototype. No campaign has been launched and no money has been charged.",
  };
}
