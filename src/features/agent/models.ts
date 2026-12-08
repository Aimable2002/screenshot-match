export type ResponseKind =
  "campaigns" | "performance" | "opportunities" | "wallet" | "experiment" | "create" | "text";
export interface Message {
  id: string;
  role: "user" | "agent";
  text: string;
  kind?: ResponseKind;
  detail?: string;
}
export interface Conversation {
  id: string;
  title: string;
  group: string;
  messages: Message[];
  draft?: CampaignDraft;
  createMessageId?: string | null;
  approved?: boolean;
}
export interface Business {
  id: string;
  name: string;
  category: string;
  location: string;
  website: string;
  audience: string;
  knowledge: string[];
}
export interface Campaign {
  id: string;
  name: string;
  objective: string;
  status: "Active" | "Paused" | "Draft";
  budget: number;
  spent: number;
  clicks: number;
  impressions: number;
  reach: number;
}
export interface Opportunity {
  id: string;
  title: string;
  description: string;
  evidence: string;
  confidence: string;
  type: "Observation" | "Hypothesis";
  action: string;
}
export interface CampaignDraft {
  objective: string;
  market: string;
  budget: string;
  destination: string;
  creative: string;
  headline: string;
  copy: string;
  audience: string;
}
export type VoiceState =
  | "Connecting"
  | "Listening"
  | "Thinking"
  | "Speaking"
  | "Interrupted"
  | "Reconnecting"
  | "Muted"
  | "Ended";
export interface SampleProfile {
  name: string;
  email: string;
  businessName: string;
}
