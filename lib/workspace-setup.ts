import "server-only";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { UserError } from "@/lib/action";
import { canonicalTimeZone } from "@/lib/time";

export const DEFAULT_PILLARS = [
  { name: "Education", description: "Practical tips and answers to common customer questions.", objective: "awareness", color: "#4f46e5" },
  { name: "Product & services", description: "Explain what you offer, who it's for and how it works.", objective: "leads", color: "#0284c7" },
  { name: "Customer proof", description: "Real reviews, results and stories — only with permission and verifiable facts.", objective: "sales", color: "#16a34a" },
  { name: "Behind the scenes", description: "Your team, process and values.", objective: "engagement", color: "#d97706" },
  { name: "Offers", description: "Promotions, launches and limited-time offers.", objective: "sales", color: "#dc2626" },
  { name: "Community", description: "Local events, collaborations and audience conversations.", objective: "engagement", color: "#7c3aed" },
];

export const TRIAL_DAYS = 14;

export async function createWorkspace(
  userId: string,
  input: { name: string; category: string; website: string; timezone: string },
) {
  const now = new Date();
  // Every time shown or computed for this workspace reads this zone, and a name Intl can't read breaks
  // those pages and the background runs for every workspace after it, so only a canonical name is stored.
  const timezone = canonicalTimeZone(input.timezone);
  if (!timezone) throw new UserError("Choose a time zone from the list, such as Asia/Kolkata.");
  return db.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: { name: input.name, ownerUserId: userId, timezone, planId: "trial" },
    });
    await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: "owner" } });
    await tx.brandProfile.create({
      data: { workspaceId: workspace.id, businessName: input.name, category: input.category, website: input.website },
    });
    await tx.subscription.create({
      data: {
        workspaceId: workspace.id,
        planId: "growth",
        status: "trialing",
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + TRIAL_DAYS * 86400_000),
      },
    });
    await tx.contentPillar.createMany({
      data: DEFAULT_PILLARS.map((p) => ({ ...p, workspaceId: workspace.id })),
    });
    await tx.auditLog.create({
      data: { workspaceId: workspace.id, actorUserId: userId, action: "workspace.created", resourceType: "workspace", resourceId: workspace.id, metadata: toJson({}) },
    });
    return workspace;
  });
}
