/**
 * Campaign return on investment. Both inputs are entered by the team (won lead values and campaign
 * spend), so results are labelled as team-entered, not verified payments.
 *
 * - ROI = (won revenue − spend) ÷ spend × 100
 * - Cost per lead = spend ÷ leads
 * - Revenue per ₹1 spent = won revenue ÷ spend
 */
export const ROI_FORMULA = "(Won revenue − spend) ÷ spend × 100. Both are entered by your team.";

export type RoiResult = {
  /** Percentage, or null when there's no spend to compare against. */
  roi: number | null;
  costPerLead: number | null;
  revenuePerRupee: number | null;
};

export function campaignRoi(input: { spend: number | null | undefined; revenue: number; leads: number }): RoiResult {
  const spend = input.spend ?? null;
  if (spend === null || spend <= 0) return { roi: null, costPerLead: null, revenuePerRupee: null };
  return {
    roi: ((input.revenue - spend) / spend) * 100,
    costPerLead: input.leads > 0 ? spend / input.leads : null,
    revenuePerRupee: input.revenue / spend,
  };
}

/** "+150%", "−40%", or "—" when ROI can't be calculated. */
export function formatRoi(roi: number | null): string {
  if (roi === null) return "—";
  const rounded = Math.round(roi);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded).toLocaleString("en-IN")}%`;
}
