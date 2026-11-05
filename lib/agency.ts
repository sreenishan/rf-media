/**
 * Agency overview helpers (pure): what needs attention in each workspace, most urgent first.
 * The server side that gathers the numbers lives in lib/agency-data.ts.
 */
export type WorkspaceSummary = {
  id: string;
  name: string;
  role: string;
  planName: string;
  status: string; // trialing | active | past_due | canceled | none
  trialDaysLeft: number | null;
  readOnly: boolean;
  accounts: number;
  accountsNeedingReconnect: number;
  isDemo: boolean;
  /** null when the member's role can't see analytics. */
  kpis: { posts: number; reach: number; reachChange: number | null; engagementRate: number | null; engagementRateChange: number | null } | null;
  scheduledNext7Days: number;
  awaitingApproval: number | null; // null when the role can't approve
  failed: number;
  leadsThisMonth: number | null; // null when the role can't see revenue
};

export type Attention = { level: "danger" | "warning" | "info"; text: string; href: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function attentionItems(s: WorkspaceSummary): Attention[] {
  const out: Attention[] = [];
  if (s.readOnly) out.push({ level: "danger", text: "Plan inactive: publishing is paused", href: "/app/billing" });
  if (s.failed > 0) out.push({ level: "danger", text: `${plural(s.failed, "post")} failed to publish`, href: "/app/publishing" });
  if (s.accountsNeedingReconnect > 0) out.push({ level: "danger", text: `${plural(s.accountsNeedingReconnect, "account")} need${s.accountsNeedingReconnect === 1 ? "s" : ""} reconnecting`, href: "/app/accounts" });
  if (s.awaitingApproval) out.push({ level: "warning", text: `${plural(s.awaitingApproval, "post")} waiting for approval`, href: "/app/approvals" });
  if (s.status === "past_due") out.push({ level: "warning", text: "Payment overdue", href: "/app/billing" });
  if (s.status === "trialing" && s.trialDaysLeft !== null && s.trialDaysLeft <= 3 && !s.readOnly)
    out.push({ level: "warning", text: s.trialDaysLeft === 0 ? "Trial ends today" : `Trial ends in ${plural(s.trialDaysLeft, "day")}`, href: "/app/billing" });
  if (s.accounts === 0) out.push({ level: "info", text: "No social account connected", href: "/app/accounts" });
  else if (s.scheduledNext7Days === 0 && !s.readOnly) out.push({ level: "info", text: "Nothing scheduled for the next 7 days", href: "/app/calendar" });
  return out;
}

/** Urgent workspaces first (danger, then warning), then by name. */
export function sortByAttention<T extends WorkspaceSummary>(list: T[]): T[] {
  const rank = (s: WorkspaceSummary) => {
    const a = attentionItems(s);
    return a.some((x) => x.level === "danger") ? 0 : a.some((x) => x.level === "warning") ? 1 : 2;
  };
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
