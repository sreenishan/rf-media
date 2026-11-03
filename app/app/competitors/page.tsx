import { Radar, ShieldCheck, Lightbulb } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { getEntitlements } from "@/lib/billing/entitlements";
import { loadPosts } from "@/lib/analytics/queries";
import { similarity } from "@/lib/strategy";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { formatDate, relativeTime } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Td, Th } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlatformIcon } from "@/components/domain";
import { UpgradeCard } from "@/components/upgrade-card";
import type { Observation } from "./actions";
import { AddCompetitor, CompetitorActions } from "./client";

export const metadata = { title: "Competitors" };

export default async function CompetitorsPage() {
  const ctx = await requireWorkspace("analytics.view");
  const ws = ctx.workspace.id;
  const ent = await getEntitlements(ws);
  const [competitors, pillars, ownPosts] = await Promise.all([
    db.competitor.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: "asc" } }),
    db.contentPillar.findMany({ where: { workspaceId: ws, active: true }, select: { name: true, description: true } }),
    loadPosts(ws, { from: new Date(Date.now() - 30 * 86400_000) }),
  ]);
  const canManage = ctx.can("insights.manage") && ent.has("competitors");
  const rows = competitors.map((c) => ({ ...c, observations: parseJson<{ observations: Observation[] }>(c.publicDataJson, { observations: [] }).observations ?? [] }));

  // Topic gaps: themes seen on competitor profiles that don't match any of your pillars.
  const themeCounts = new Map<string, number>();
  for (const r of rows) for (const t of r.observations[0]?.themes ?? []) themeCounts.set(t.toLowerCase(), (themeCounts.get(t.toLowerCase()) ?? 0) + 1);
  const gaps = [...themeCounts.entries()]
    .filter(([t]) => !pillars.some((p) => similarity(`${p.name} ${p.description}`, t) > 0.2 || p.name.toLowerCase().includes(t)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  return (
    <>
      <PageHeader
        title="Competitor & public insights"
        description="Benchmark your cadence and themes against public profiles you choose. Your team logs what's publicly visible; we never access anyone's private analytics or audience data."
        actions={canManage && <AddCompetitor count={competitors.length} limit={ent.plan.limits.competitors} />}
      />
      {!ent.has("competitors") && <UpgradeCard feature="competitors" />}

      <div className="mb-6 flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-[13px] text-fg-2">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
        <p>
          Observations are entered by your team from public profiles and timestamped. Visible likes and comments are approximate and don't reflect reach. Use this to spot topic gaps — never to copy someone else's content.
        </p>
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={Radar} title="No competitors added" description="Add 2–5 public accounts in your space to compare posting cadence, formats and themes." />
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="overflow-hidden">
            <CardHeader title="Comparison" description="Your figures are from your connected accounts (last 30 days). Theirs are the latest public observation." />
            <Table>
              <thead>
                <tr>
                  <Th>Account</Th>
                  <Th className="text-right">Posts / 30d</Th>
                  <Th>Formats seen</Th>
                  <Th>Themes</Th>
                  <Th>Observed</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                <tr className="bg-primary-soft/40">
                  <Td className="font-medium">You (connected accounts)</Td>
                  <Td className="text-right tabular">{ownPosts.length}</Td>
                  <Td className="text-xs">{[...new Set(ownPosts.map((p) => FORMAT_LABELS[p.format as Format] ?? p.format))].join(", ") || "—"}</Td>
                  <Td className="text-xs">{pillars.map((p) => p.name).join(", ") || "—"}</Td>
                  <Td className="text-xs text-muted">Platform data</Td>
                  <Td />
                </tr>
                {rows.map((r) => {
                  const o = r.observations[0];
                  return (
                    <tr key={r.id}>
                      <Td>
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <PlatformIcon platform={r.platform} size="sm" />
                          {r.url ? (
                            <a href={r.url} target="_blank" rel="noreferrer" className="font-medium hover:text-primary">
                              {r.handle}
                            </a>
                          ) : (
                            <span className="font-medium">{r.handle}</span>
                          )}
                        </span>
                      </Td>
                      <Td className="text-right tabular">{o?.postsLast30 ?? "—"}</Td>
                      <Td className="text-xs">{o?.formats.map((f) => FORMAT_LABELS[f as Format] ?? f).join(", ") || "—"}</Td>
                      <Td className="max-w-[220px] text-xs">{o?.themes.join(", ") || "—"}</Td>
                      <Td className="text-xs whitespace-nowrap text-muted" title={o ? formatDate(o.observedAt) : undefined}>
                        {o ? `${relativeTime(o.observedAt)} · ${o.by}` : <Badge tone="warning">Not observed yet</Badge>}
                      </Td>
                      <Td>{canManage && <CompetitorActions competitor={{ id: r.id, platform: r.platform, handle: r.handle, url: r.url, notes: r.notes }} />}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>

          <Card>
            <CardHeader title="Topic gaps" description="Themes competitors cover that none of your pillars do." />
            <CardBody>
              {gaps.length === 0 ? (
                <p className="text-sm text-muted">Log observations with themes to see gaps.</p>
              ) : (
                <ul className="space-y-3">
                  {gaps.map(([t, n]) => (
                    <li key={t} className="flex gap-2.5">
                      <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
                      <div>
                        <p className="text-sm font-medium capitalize">{t}</p>
                        <p className="text-xs text-muted">
                          Seen on {n} competitor{n > 1 ? "s" : ""}. Consider your own angle on it — based on your expertise and real customer questions.
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
