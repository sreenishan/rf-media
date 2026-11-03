import { authorize, ForbiddenError } from "@/lib/workspace";
import { loadPosts, rangeFromParam } from "@/lib/analytics/queries";
import { engagementRate, engagements } from "@/lib/analytics/metrics";
import { recordUsage } from "@/lib/billing/entitlements";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Prevent spreadsheet formula injection and escape quotes.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export async function GET(req: Request) {
  let ctx;
  try {
    ctx = await authorize("analytics.view");
  } catch (e) {
    return new Response(e instanceof ForbiddenError ? e.message : "Forbidden", { status: 403 });
  }
  const url = new URL(req.url);
  const range = rangeFromParam(url.searchParams.get("range") ?? undefined);
  const account = url.searchParams.get("account");
  const posts = await loadPosts(ctx.workspace.id, { accountIds: account ? [account] : undefined, from: range.from, to: range.to });
  const header = ["published_at_utc", "platform", "account", "format", "pillar", "caption", "reach", "impressions", "likes", "comments", "shares", "saves", "video_views", "link_clicks", "engagements", "engagement_rate_pct", "source"];
  const rows = posts.map((p) => [
    p.publishedAt.toISOString(),
    p.socialAccount.platform,
    p.socialAccount.username,
    p.format,
    p.pillar?.name ?? "",
    p.caption,
    p.reach,
    p.impressions,
    p.likes,
    p.comments,
    p.shares,
    p.saves,
    p.videoViews,
    p.linkClicks,
    engagements(p),
    engagementRate(p)?.toFixed(2) ?? "",
    p.source,
  ]);
  await recordUsage(ctx.workspace.id, ctx.user.id, "report_export", { kind: "analytics_csv", days: range.days });
  const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  return new Response(`﻿${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="analytics-${range.days}d-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
