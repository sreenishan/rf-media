/** Illustrative price hypotheses from the PRD — validate with customers before launch. Amounts in INR. */
export type Feature =
  | "audit"
  | "best_time"
  | "competitors"
  | "action_plan"
  | "campaigns"
  | "leads"
  | "advanced_reports"
  | "white_label"
  | "team";

export type PlanId = "starter" | "growth" | "agency";

export type Plan = {
  id: PlanId;
  name: string;
  tier: string;
  description: string;
  monthly: number;
  annual: number; // per year
  limits: { accounts: number; scheduledPostsPerMonth: number; aiGenerationsPerMonth: number; seats: number; analyticsHistoryDays: number; competitors: number };
  features: Feature[];
  highlights: string[];
};

export const PLANS: Record<PlanId, Plan> = {
  starter: {
    id: "starter",
    name: "Starter",
    tier: "Content Automation",
    description: "For solo owners and creators who want to publish consistently.",
    monthly: 699,
    annual: 6990,
    limits: { accounts: 3, scheduledPostsPerMonth: 60, aiGenerationsPerMonth: 100, seats: 1, analyticsHistoryDays: 90, competitors: 0 },
    features: [],
    highlights: ["3 social accounts", "100 AI generations / month", "Content calendar & drafts", "Scheduling where supported", "Basic analytics (90 days)"],
  },
  growth: {
    id: "growth",
    name: "Growth",
    tier: "Growth Intelligence",
    description: "For businesses that want to understand what works and improve every week.",
    monthly: 1999,
    annual: 19990,
    limits: { accounts: 8, scheduledPostsPerMonth: 300, aiGenerationsPerMonth: 500, seats: 3, analyticsHistoryDays: 365, competitors: 5 },
    features: ["audit", "best_time", "competitors", "action_plan", "team"],
    highlights: ["Everything in Starter", "8 accounts · 3 seats", "Account audit & action plan", "Best-time-to-post insights", "Public competitor benchmarks"],
  },
  agency: {
    id: "agency",
    name: "Agency",
    tier: "Revenue Intelligence",
    description: "For teams and agencies tracking leads and revenue across clients.",
    monthly: 4999,
    annual: 49990,
    limits: { accounts: 25, scheduledPostsPerMonth: 1500, aiGenerationsPerMonth: 2000, seats: 10, analyticsHistoryDays: 730, competitors: 20 },
    features: ["audit", "best_time", "competitors", "action_plan", "team", "campaigns", "leads", "advanced_reports", "white_label"],
    highlights: ["Everything in Growth", "25 accounts · 10 seats", "Campaigns, UTM links & leads", "Conversion & ROI reporting", "White-label client reports", "Approval workflows for clients"],
  },
};

export const PLAN_LIST = [PLANS.starter, PLANS.growth, PLANS.agency];

export const FEATURE_LABELS: Record<Feature, { label: string; plan: PlanId }> = {
  audit: { label: "Account audit", plan: "growth" },
  best_time: { label: "Best-time insights", plan: "growth" },
  competitors: { label: "Competitor insights", plan: "growth" },
  action_plan: { label: "Growth action plan", plan: "growth" },
  team: { label: "Team members", plan: "growth" },
  campaigns: { label: "Campaigns & tracked links", plan: "agency" },
  leads: { label: "Leads & revenue", plan: "agency" },
  advanced_reports: { label: "Advanced reports", plan: "agency" },
  white_label: { label: "White-label reports", plan: "agency" },
};

/**
 * Whether a workspace can use a feature. An active trial unlocks every feature so people can try the
 * whole product (usage limits still come from the trial plan); paid plans get only their own features.
 */
export function featureEnabled(plan: Plan, feature: Feature, state: { trialing: boolean; readOnly: boolean }): boolean {
  if (state.readOnly) return false;
  return state.trialing || plan.features.includes(feature);
}

export function getPlan(id: string): Plan {
  return PLANS[(id in PLANS ? id : "growth") as PlanId];
}
