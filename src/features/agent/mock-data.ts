import type { Business, Campaign, Conversation, Opportunity } from "./models";
export const businesses: Business[] = [
  {
    id: "bloom",
    name: "Bloom & Brew",
    category: "Coffee & flowers",
    location: "Cape Town, South Africa",
    website: "https://bloomandbrew.example",
    audience: "Local coffee lovers, ages 25–45",
    knowledge: [
      "Neighborhood coffee and flower shop in Cape Town.",
      "Known for specialty coffee, seasonal bouquets and weekend brunch.",
      "Primary goal: attract more local customers and grow weekday visits.",
    ],
  },
  {
    id: "studio",
    name: "The Green Studio",
    category: "Plant & lifestyle shop",
    location: "Cape Town, South Africa",
    website: "https://greenstudio.example",
    audience: "Plant lovers and home decorators, ages 25–50",
    knowledge: [
      "Independent plant and lifestyle store.",
      "Sells indoor plants, handmade pots and plant-care workshops.",
      "Primary goal: increase workshop bookings and online sales.",
    ],
  },
];
export const campaigns: Campaign[] = [
  {
    id: "c1",
    name: "Your morning, made better",
    objective: "Store visits",
    status: "Active",
    budget: 4500,
    spent: 1840,
    clicks: 920,
    impressions: 48600,
    reach: 31200,
  },
  {
    id: "c2",
    name: "A little bloom for your day",
    objective: "Website traffic",
    status: "Active",
    budget: 3000,
    spent: 1260,
    clicks: 630,
    impressions: 34200,
    reach: 22400,
  },
  {
    id: "c3",
    name: "Weekend brunch at Bloom",
    objective: "Engagement",
    status: "Paused",
    budget: 2000,
    spent: 740,
    clicks: 370,
    impressions: 21400,
    reach: 15600,
  },
];
export const conversations: Conversation[] = [
  {
    id: "morning",
    title: "Our next growth move",
    group: "Today",
    messages: [
      { id: "m1", role: "user", text: "What should we focus on next?" },
      {
        id: "m2",
        role: "agent",
        text: "Your weekday visits are our biggest opportunity. Here are three ideas grounded in the sample business data.",
        kind: "opportunities",
      },
    ],
  },
  {
    id: "weekend",
    title: "Weekend campaign ideas",
    group: "Yesterday",
    messages: [
      { id: "m3", role: "user", text: "Give me some weekend campaign ideas." },
      {
        id: "m4",
        role: "agent",
        text: "Let’s test a coffee-and-flowers bundle for your local audience. A small, focused experiment will tell us whether the offer brings new visitors.",
        kind: "experiment",
        detail: "o1",
      },
    ],
  },
  {
    id: "performance",
    title: "How are our ads doing?",
    group: "Yesterday",
    messages: [
      { id: "m5", role: "user", text: "How are our ads doing?" },
      {
        id: "m6",
        role: "agent",
        text: "Your coffee campaign leads on reach, with a consistent R2.00 cost per click across campaigns. Here’s your sample performance report.",
        kind: "performance",
      },
    ],
  },
  {
    id: "audience",
    title: "Finding our ideal customers",
    group: "Previous 7 days",
    messages: [
      { id: "m7", role: "user", text: "Who is our ideal customer?" },
      {
        id: "m8",
        role: "agent",
        text: "Based on the sample profile, start with local coffee lovers aged 25–45 within 5 km of the store. Test weekday commuters and weekend flower buyers as separate groups. This is a hypothesis to validate, not a verified audience insight.",
      },
    ],
  },
];
export const opportunities: Opportunity[] = [
  {
    id: "o1",
    title: "Turn quiet weekdays into your next opportunity",
    description:
      "A coffee-and-flowers bundle could give nearby customers a new reason to visit Monday to Thursday.",
    evidence:
      "Sample observation: weekday footfall is 32% lower than weekends. The bundle’s effect has not yet been tested.",
    confidence: "High potential",
    type: "Hypothesis",
    action: "Plan a weekday experiment",
  },
  {
    id: "o2",
    title: "Reach the people already around the corner",
    description:
      "Focus your next campaign on customers within 5 km, rather than spreading your budget across the entire city.",
    evidence:
      "Sample observation: 68% of recorded store visitors live within 5 km. A narrower audience may improve efficiency.",
    confidence: "Medium confidence",
    type: "Observation",
    action: "Explore a local campaign",
  },
  {
    id: "o3",
    title: "Make your best customers your best advocates",
    description:
      "Test a bring-a-friend offer to encourage repeat customers to introduce someone new.",
    evidence:
      "Sample observation: returning customers make up 42% of visits. Referral uptake is still unverified.",
    confidence: "Worth testing",
    type: "Hypothesis",
    action: "Plan a referral experiment",
  },
];
export const trends = [
  { day: "Mon", clicks: 210, spend: 420 },
  { day: "Tue", clicks: 235, spend: 470 },
  { day: "Wed", clicks: 260, spend: 520 },
  { day: "Thu", clicks: 245, spend: 490 },
  { day: "Fri", clicks: 310, spend: 620 },
  { day: "Sat", clicks: 370, spend: 740 },
  { day: "Sun", clicks: 290, spend: 580 },
];
export const wallet = { balance: 12500, available: 8500, reserved: 4000, spend: 3840, fees: 384 };
export const transactions = [
  { id: "t1", title: "Wallet top-up", date: "4 Dec 2026", amount: 15000, type: "Credit" },
  {
    id: "t2",
    title: "Morning coffee campaign",
    date: "5 Dec 2026",
    amount: -1840,
    type: "Advertising",
  },
  { id: "t3", title: "Flowers campaign", date: "6 Dec 2026", amount: -1260, type: "Advertising" },
  {
    id: "t4",
    title: "Weekend brunch campaign",
    date: "7 Dec 2026",
    amount: -740,
    type: "Advertising",
  },
  { id: "t5", title: "Management fee", date: "7 Dec 2026", amount: -384, type: "Fee" },
  { id: "t6", title: "Opening balance", date: "1 Dec 2026", amount: 1724, type: "Credit" },
];
export const plans = [
  {
    name: "Starter",
    price: 299,
    description: "A thoughtful first step for your business.",
    features: [
      "One business workspace",
      "Growth conversations & plans",
      "Creative drafts",
      "Campaign insights",
    ],
  },
  {
    name: "Growth",
    price: 799,
    description: "A growth partner for your next chapter.",
    features: [
      "Everything in Starter",
      "Campaign proposal workflows",
      "Growth experiments",
      "Performance reporting",
      "Live voice conversations",
    ],
  },
  {
    name: "Scale",
    price: 1499,
    description: "More room for ambitious businesses.",
    features: [
      "Everything in Growth",
      "Multiple business workspaces",
      "Expanded creative capacity",
      "Priority assistance",
      "Advanced growth planning",
    ],
  },
];
