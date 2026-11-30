import "server-only";
import { db } from "@/lib/db";
import type { WorkspaceContext } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { getEntitlements } from "@/lib/billing/entitlements";
import { overview, rangeFromParam, bestTimeFor, loadPosts } from "@/lib/analytics/queries";
import { growthAdvice } from "@/lib/analytics/advisor";
import { hashtagPerformance, strongHashtags } from "@/lib/analytics/hashtags";
import { engagementRate } from "@/lib/analytics/metrics";
import { conversion } from "@/lib/conversion";
import { campaignRoi, formatRoi } from "@/lib/roi";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { formatInZone } from "@/lib/time";
import type { FactBlock } from "@/lib/assistant";

const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "not available" : `${v.toFixed(d)}%`);
const n = (v: number) => Math.round(v).toLocaleString("en-IN");
const change = (v: number | null) => (v === null || !Number.isFinite(v) ? "no comparison available" : `${v >= 0 ? "up" : "down"} ${Math.abs(v).toFixed(1)}%`);
const fmtLabel = (f: string) => FORMAT_LABELS[f as Format] ?? f;

/**
 * Gathers the workspace's own data as numbered fact blocks for the assistant. Only data the
 * member's role may see is included; anything missing is stated as missing rather than guessed.
 */
export async function gatherFacts(ctx: WorkspaceContext, now = new Date()): Promise<FactBlock[]> {
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const seeAnalytics = ctx.can("analytics.view");
  const seeRevenue = ctx.can("revenue.manage");
  const blocks: Omit<FactBlock, "id">[] = [];

  const [ent, accounts, brand, statusCounts, upcoming, recs] = await Promise.all([
    getEntitlements(ws),
    db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: { not: "disconnected" } }, select: { platform: true, displayName: true, isDemo: true, connectionStatus: true } }),
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    db.contentItem.groupBy({ by: ["status"], where: { workspaceId: ws }, _count: { _all: true } }),
    db.contentItem.findMany({
      where: { workspaceId: ws, scheduledAt: { gte: now, lt: new Date(now.getTime() + 14 * 86400_000) }, status: { in: ["idea", "draft", "review", "approved", "scheduled"] } },
      orderBy: { scheduledAt: "asc" },
      take: 15,
      select: { title: true, hook: true, status: true, scheduledAt: true, socialAccount: { select: { platform: true } } },
    }),
    db.recommendation.findMany({ where: { workspaceId: ws, status: { in: ["new", "accepted"] } }, orderBy: { createdAt: "desc" }, take: 6, select: { title: true, nextStep: true, priority: true, status: true } }),
  ]);

  blocks.push({
    title: "Workspace",
    href: "/app/settings",
    lines: [
      `Name: ${ctx.workspace.name}. Today is ${formatInZone(now, tz, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} (${tz}).`,
      `Plan: ${ent.plan.name}${ent.status === "trialing" ? ` trial, ${ent.trialDaysLeft} days left` : ` (${ent.status})`}.`,
    ],
  });

  blocks.push({
    title: "Connected accounts",
    href: "/app/accounts",
    lines: accounts.length
      ? accounts.map((a) => `${getPlatform(a.platform).name}: ${a.displayName}${a.isDemo ? " (demo account with sample data, not real results)" : ""}, status ${a.connectionStatus}.`)
      : ["No social accounts are connected, so there is no analytics data."],
  });

  if (brand) {
    blocks.push({
      title: "Brand profile",
      href: "/app/brand",
      lines: [
        `Business: ${brand.businessName || ctx.workspace.name}${brand.category ? ` (${brand.category})` : ""}${brand.location ? `, ${brand.location}` : ""}.`,
        brand.audienceDescription ? `Audience: ${brand.audienceDescription}` : "Audience: not described yet.",
        `Tone: ${brand.tone}. Products/services: ${stringList(brand.productsServices).join(", ") || "not listed"}.`,
        brand.offers ? `Current offers: ${brand.offers}` : "Current offers: none listed.",
      ],
    });
  }

  if (seeAnalytics && accounts.length) {
    const r30 = rangeFromParam("30", tz, now);
    const r7 = rangeFromParam("7", tz, now);
    const [ov, ov7, best, posts90] = await Promise.all([overview(ws, r30), overview(ws, r7), bestTimeFor(ws, { timeZone: tz }), loadPosts(ws, { from: new Date(now.getTime() - 90 * 86400_000) })]);
    const t = ov.totals;
    blocks.push({
      title: "Results, last 30 days vs the 30 days before",
      href: "/app/analytics",
      lines: [
        `Posts published: ${n(t.posts)} (previous period ${n(t.postsPrev)}).`,
        `${ov.labels.reach} (people reached more than once are counted each time, so this is not unique people): ${n(t.reach)}, ${change(t.reachChange)}.`,
        `Engagement rate: ${pct(t.engagementRate)}${t.engagementRateChange !== null ? `, ${t.engagementRateChange >= 0 ? "up" : "down"} ${Math.abs(t.engagementRateChange).toFixed(1)} percentage points` : ""}.`,
        `Follower change: ${t.followerChange === null ? "not reported" : `${t.followerChange >= 0 ? "+" : ""}${n(t.followerChange)}`}. Link clicks: ${n(t.clicks)}, ${change(t.clicksChange)}.`,
        ...(ov.hasDemo ? ["Some of this comes from demo accounts (sample data, not real results)."] : []),
      ],
    });
    blocks.push({
      title: "Results, last 7 days vs the 7 days before",
      href: "/app/analytics?range=7",
      lines: [`Posts: ${n(ov7.totals.posts)} (before: ${n(ov7.totals.postsPrev)}). ${ov7.labels.reach}: ${n(ov7.totals.reach)}, ${change(ov7.totals.reachChange)}. Engagement rate: ${pct(ov7.totals.engagementRate)}.`],
    });

    const toAdv = (p: (typeof ov.posts)[number]) => ({ ...p, pillar: p.pillar?.name ?? null });
    const advice = growthAdvice({ days: 30, posts: ov.posts.map(toAdv), prevPosts: ov.prevPosts.map(toAdv), bestTime: best.status === "ok" ? (best.recommendations[0] ?? null) : null, formatLabel: fmtLabel });
    blocks.push({ title: "Growth Advisor (last 30 days)", href: "/app", lines: [advice.headline, ...(advice.suggestion ? [advice.suggestion] : []), ...advice.insights.map((i) => `${i.title}: ${i.evidence} Next step: ${i.nextStep} (${i.confidence} confidence)`)] });

    blocks.push({
      title: "Engagement by format and content pillar (last 30 days)",
      href: "/app/analytics",
      lines: [
        ...ov.byFormat.map((f) => `Format ${fmtLabel(f.key)}: ${pct(f.engagementRate)} engagement across ${f.posts} posts${f.posts < 5 ? " (small sample)" : ""}.`),
        ...ov.byPillar.map((p) => `Pillar "${p.key}": ${pct(p.engagementRate)} engagement across ${p.posts} posts${p.posts < 5 ? " (small sample)" : ""}.`),
      ],
    });

    blocks.push({
      title: "Best times to post",
      href: "/app/best-time",
      lines:
        best.status === "ok"
          ? best.recommendations.slice(0, 3).map((r, i) => `${i === 0 ? "Best" : `Alternative ${i}`}: ${r.label}, ${r.index.toFixed(2)}× typical engagement from ${r.samples} posts (${r.confidence} confidence).`)
          : [best.explanation],
    });

    const tags = hashtagPerformance(posts90);
    blocks.push({
      title: "Hashtags (last 90 days)",
      href: "/app/analytics?range=90",
      lines:
        tags.status === "ok"
          ? [
              `Overall engagement ${pct(tags.overall)} across ${tags.totalPosts} posts.`,
              ...strongHashtags(tags).map((h) => `#${h.tag}: ${pct(h.engagementRate)} across ${h.uses} posts (above average).`),
              ...tags.tags.slice(-2).map((h) => `#${h.tag}: ${pct(h.engagementRate)} across ${h.uses} posts (among the lowest).`),
            ]
          : [`Not enough hashtag data: ${tags.postsWithTags} of ${tags.totalPosts} posts use hashtags.`],
    });

    const top = [...ov.posts].sort((a, b) => (b.reach ?? 0) - (a.reach ?? 0)).slice(0, 3);
    blocks.push({
      title: "Top posts by reach (last 30 days)",
      href: "/app/analytics",
      lines: top.length
        ? top.map((p) => `"${p.caption.split("\n")[0]!.slice(0, 80)}" (${fmtLabel(p.format)} on ${getPlatform(p.socialAccount.platform).name}, ${formatInZone(p.publishedAt, tz, { day: "numeric", month: "short" })}): reach ${n(p.reach ?? 0)}, engagement ${pct(engagementRate(p))}.`)
        : ["No posts in the last 30 days."],
    });
  }

  const counts = Object.fromEntries(statusCounts.map((s) => [s.status, s._count._all]));
  blocks.push({
    title: "Content pipeline",
    href: "/app/calendar?view=list",
    lines: [
      `Ideas: ${counts.idea ?? 0}, drafts: ${counts.draft ?? 0}, waiting for approval: ${counts.review ?? 0}, approved: ${counts.approved ?? 0}, scheduled: ${counts.scheduled ?? 0}, failed to publish: ${counts.failed ?? 0}.`,
      ...(upcoming.length
        ? upcoming.map((u) => `${formatInZone(u.scheduledAt!, tz, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}: "${(u.title || u.hook || "Untitled").slice(0, 70)}" (${u.status}${u.socialAccount ? `, ${getPlatform(u.socialAccount.platform).name}` : ""}). ${u.status === "scheduled" ? "" : "Not scheduled yet; it won't publish until scheduled."}`.trim())
        : ["Nothing is planned or scheduled for the next 14 days."]),
    ],
  });

  blocks.push({
    title: "Action plan (open recommendations)",
    href: "/app/plan",
    lines: recs.length ? recs.map((r) => `${r.title} (${r.priority} priority, ${r.status}). Next step: ${r.nextStep}`) : ["No open recommendations. Running an account audit creates them."],
  });

  if (seeRevenue && ent.has("leads")) {
    const since = new Date(now.getTime() - 90 * 86400_000);
    const [leads, campaigns] = await Promise.all([
      db.lead.findMany({ where: { workspaceId: ws, createdAt: { gte: since } }, select: { status: true, valueAmount: true, campaignId: true } }),
      db.campaign.findMany({ where: { workspaceId: ws, status: { not: "archived" } }, include: { trackedLinks: { select: { clickCount: true } }, leads: { select: { status: true, valueAmount: true } } } }),
    ]);
    const won = leads.filter((l) => l.status === "won");
    blocks.push({
      title: "Leads and revenue (last 90 days; revenue is entered by the team, not verified payments)",
      href: "/app/leads",
      lines: [
        `Leads: ${leads.length}. Qualified or won: ${leads.filter((l) => l.status === "qualified" || l.status === "won").length}. Won: ${won.length}, worth ₹${n(won.reduce((s, l) => s + (l.valueAmount ?? 0), 0))}.`,
        ...campaigns.map((c) => {
          const clicks = c.trackedLinks.reduce((s, l) => s + l.clickCount, 0);
          const wonC = c.leads.filter((l) => l.status === "won");
          const revenue = wonC.reduce((s, l) => s + (l.valueAmount ?? 0), 0);
          const conv = conversion({ clicks, leads: c.leads.length, won: wonC.length, revenue });
          const roi = campaignRoi({ spend: c.spendAmount, revenue, leads: c.leads.length });
          return `Campaign "${c.name}" (${c.status}): ${n(clicks)} link clicks, ${c.leads.length} leads (click→lead ${conv.clickToLead.display}${conv.clickToLead.smallSample ? ", small sample" : ""}), ${wonC.length} won, ₹${n(revenue)} won revenue, spend ${c.spendAmount === null ? "not entered" : `₹${n(c.spendAmount)}`}, ROI ${formatRoi(roi.roi)}.`;
        }),
      ],
    });
  }

  return blocks.map((b, i) => ({ ...b, id: `F${i + 1}` }));
}
