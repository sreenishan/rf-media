/**
 * Reads numbers typed by people: "2500", "2,500", "₹2,500", "2 500", "2500.50". Empty means "no
 * value" (null); anything else that isn't a number becomes NaN so validation can say so, instead of
 * the browser's number field silently turning bad input into an empty value.
 */
export function parseTypedNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  const s = String(v).trim().replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/[\s,]/g, "");
  if (s === "") return null;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
}
