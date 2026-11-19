/** Can fully automatic mode finish this post: a plan draft, in a workspace with automation on and no required approval? */
export function autoFinishable(item: { contentPlanId: string | null; status: string }, ws: { automationMode: string; requireApproval: boolean }): boolean {
  return !!item.contentPlanId && item.status === "draft" && ws.automationMode === "automatic" && !ws.requireApproval;
}
