/**
 * Conversion rates for campaigns and tracked links.
 *
 * - Click → lead = leads ÷ link clicks × 100
 * - Lead → won  = won leads ÷ leads × 100
 *
 * Leads are attributed by the team (or by a tracked link), and a campaign can also get leads that
 * didn't come through a link click (a DM, a call), so click → lead can exceed 100%. That case is
 * flagged rather than shown as a rate, and small samples are marked so nobody acts on noise.
 */
export const CLICK_TO_LEAD_FORMULA = "Leads ÷ link clicks × 100. Leads that didn't come through a link (DMs, calls) also count.";
export const LEAD_TO_WON_FORMULA = "Won leads ÷ all leads × 100. Status is set by your team.";
/** Below this many clicks (or leads), a rate is shown but marked as a small sample. */
export const MIN_SAMPLE = 20;

export type Rate = { value: number | null; display: string; smallSample: boolean };

export function rate(part: number, whole: number): Rate {
  if (whole <= 0) return { value: null, display: "—", smallSample: false };
  const value = (part / whole) * 100;
  const display = value > 100 ? ">100%" : value > 0 && value < 0.1 ? "<0.1%" : `${value.toFixed(1)}%`;
  return { value, display, smallSample: whole < MIN_SAMPLE };
}

export type ConversionRow = { clicks: number; leads: number; won: number; revenue: number };
export type Conversion = ConversionRow & { clickToLead: Rate; leadToWon: Rate };

export function conversion(row: ConversionRow): Conversion {
  return { ...row, clickToLead: rate(row.leads, row.clicks), leadToWon: rate(row.won, row.leads) };
}

/** Totals for a set of rows, recomputing the rates (never averaging percentages). */
export function totalConversion(rows: ConversionRow[]): Conversion {
  const t = rows.reduce((a, r) => ({ clicks: a.clicks + r.clicks, leads: a.leads + r.leads, won: a.won + r.won, revenue: a.revenue + r.revenue }), {
    clicks: 0,
    leads: 0,
    won: 0,
    revenue: 0,
  });
  return conversion(t);
}
