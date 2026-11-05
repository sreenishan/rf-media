/**
 * White-label report branding (pure). Agencies can put their own name, colour and logo on reports,
 * and on the Agency plan (or trial) remove the "Generated with RF Media" credit. Values are
 * re-validated when read, so a bad stored value can never break or inject into a report.
 */
export type StoredBranding = { reportBrandName: string; reportBrandColor: string; reportLogoUrl: string; reportHideCredit: boolean };
export type ReportBranding = { name: string | null; color: string | null; logoUrl: string | null; showPlatformCredit: boolean };

const HEX = /^#[0-9a-f]{6}$/i;

export function cleanColor(v: string): string | null {
  const t = v.trim();
  return HEX.test(t) ? t.toLowerCase() : null;
}

/** Only https image links (no data:, javascript: or http:), at most 500 characters. */
export function cleanLogoUrl(v: string): string | null {
  const t = v.trim();
  if (!t || t.length > 500) return null;
  try {
    const u = new URL(t);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

export function resolveReportBranding(stored: StoredBranding, canWhiteLabel: boolean): ReportBranding {
  const name = stored.reportBrandName.trim().slice(0, 80) || null;
  return {
    name,
    color: cleanColor(stored.reportBrandColor),
    logoUrl: cleanLogoUrl(stored.reportLogoUrl),
    // The credit can only be hidden on a plan that includes white-labelling.
    showPlatformCredit: !(stored.reportHideCredit && canWhiteLabel),
  };
}
