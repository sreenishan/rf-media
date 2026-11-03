import { Radar, ShieldCheck, Lightbulb } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { getEntitlements } from "@/lib/billing/entitlements";
import { loadPosts } from "@/lib/analytics/queries";
import { similarity } from "@/lib/strategy";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { formatDate, relativeTime } from "@/lib/utils";
import { PageHeader, EmptyState, Notice, Table, Td, Th } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge, PlatformIcon } from "@/components/domain";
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

  // Display values shared by the table (xl) and the stacked list (below xl).
  const ownDemo = ownPosts.some((p) => p.socialAccount.isDemo);
  const ownSource = ownDemo ? "Demo data" : "Platform data";
  const ownFormats = [...new Set(ownPosts.map((p) => FORMAT_LABELS[p.format as Format] ?? p.format))].join(", ") || "—";
  const ownThemes = pillars.map((p) => p.name).join(", ") || "—";
  const limit = ent.plan.limits.competitors;
  const atLimit = competitors.length >= limit;
  const actionsFor = (r: (typeof rows)[number]) => ({ id: r.id, platform: r.platform, handle: r.handle, url: r.url, notes: r.notes });

  return (
    <>
      <PageHeader
        title="Competitor & public insights"
        description="Benchmark your cadence and themes against public profiles you choose. Your team logs what's publicly visible; we never access anyone's private analytics or audience data."
        actions={
          canManage &&
          (atLimit ? (
            // A disabled button can't show why (no tooltip on disabled), so say it and offer a way forward.
            <>
              <span className="text-xs text-muted">
                {limit === 0 ? (
                  "Competitor tracking isn't included in your plan."
                ) : (
                  <>
                    Plan limit reached (<span className="tabular">{competitors.length} of {limit}</span>). Remove one to add another.
                  </>
                )}
              </span>
              {/* When the plan lacks the feature, UpgradeCard below already offers the upgrade. */}
              {ent.has("competitors") && (
                <ButtonLink href="/app/billing" variant="secondary">
                  View plans
                </ButtonLink>
              )}
            </>
          ) : (
            <>
              <span className="text-xs text-muted tabular">
                {competitors.length} of {limit} tracked
              </span>
              <AddCompetitor count={competitors.length} limit={limit} />
            </>
          ))
        }
      />
      {!ent.has("competitors") && <UpgradeCard feature="competitors" />}

      <Notice tone="success" icon={ShieldCheck} title="Public data only.">
        Observations are entered by your team from public profiles and timestamped. Visible likes and comments are approximate and don't reflect reach. Use this to spot topic gaps — never to copy someone else's content.
      </Notice>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={Radar}
            title="No competitors added"
            description="Add 2–5 public accounts in your space to compare posting cadence, formats and themes."
            action={canManage && limit > 0 ? <AddCompetitor count={0} limit={limit} /> : undefined}
          />
        </Card>
      ) : (
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <CardHeader title="Comparison" description="Your figures are from your connected accounts (last 30 days). Theirs are the latest public observation." />

            {/* Wide screens: the full comparison table. */}
            <div className="hidden xl:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Account</Th>
                    <Th className="text-right">Posts / 30d</Th>
                    <Th>Formats seen</Th>
                    <Th>Themes</Th>
                    <Th>Observed</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-primary-soft/40">
                    <Td>
                      <p className="flex flex-wrap items-center gap-2 font-medium text-fg">You {ownDemo && <DemoBadge />}</p>
                      <p className="text-xs text-muted">Connected accounts</p>
                    </Td>
                    <Td className="text-right tabular">{ownPosts.length}</Td>
                    <Td className="text-xs">{ownFormats}</Td>
                    <Td className="text-xs">
                      <div className="min-w-40">{ownThemes}</div>
                    </Td>
                    <Td className="text-xs text-muted">{ownSource}</Td>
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
                        <Td className="text-xs">
                          <div className="max-w-[220px] min-w-40">{o?.themes.join(", ") || "—"}</div>
                        </Td>
                        <Td className="text-xs text-muted" title={o ? formatDate(o.observedAt) : undefined}>
                          {o ? (
                            <>
                              <span className="block whitespace-nowrap">{relativeTime(o.observedAt)}</span>
                              <span className="block">by {o.by}</span>
                            </>
                          ) : (
                            <Badge tone="warning">Not observed yet</Badge>
                          )}
                        </Td>
                        <Td className="w-px whitespace-nowrap">{canManage && <CompetitorActions competitor={actionsFor(r)} />}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>

            {/* Narrower screens: the same rows stacked, so Log and every column stay reachable without sideways scrolling. */}
            <ul className="divide-y divide-border border-t border-border xl:hidden">
              <li className="bg-primary-soft/40 px-5 py-4">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">You {ownDemo && <DemoBadge />}</p>
                <p className="text-xs text-muted">Connected accounts · {ownSource}</p>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div>
                    <dt className="text-muted">Posts / 30d</dt>
                    <dd className="font-medium text-fg-2 tabular">{ownPosts.length}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted">Formats</dt>
                    <dd className="text-fg-2">{ownFormats}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted">Themes</dt>
                    <dd className="text-fg-2">{ownThemes}</dd>
                  </div>
                </dl>
              </li>
              {rows.map((r) => {
                const o = r.observations[0];
                return (
                  <li key={r.id} className="px-5 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2 text-sm">
                        <PlatformIcon platform={r.platform} size="sm" />
                        {r.url ? (
                          <a href={r.url} target="_blank" rel="noreferrer" className="truncate font-medium text-fg hover:text-primary">
                            {r.handle}
                          </a>
                        ) : (
                          <span className="truncate font-medium text-fg">{r.handle}</span>
                        )}
                      </div>
                      {canManage && (
                        <div className="shrink-0">
                          <CompetitorActions competitor={actionsFor(r)} />
                        </div>
                      )}
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                      <div>
                        <dt className="text-muted">Posts / 30d</dt>
                        <dd className="font-medium text-fg-2 tabular">{o?.postsLast30 ?? "—"}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">Observed</dt>
                        <dd className="text-fg-2">
                          {o ? (
                            <span title={formatDate(o.observedAt)}>
                              {relativeTime(o.observedAt)} · by {o.by}
                            </span>
                          ) : (
                            <Badge tone="warning">Not observed yet</Badge>
                          )}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-muted">Formats</dt>
                        <dd className="text-fg-2">{o?.formats.map((f) => FORMAT_LABELS[f as Format] ?? f).join(", ") || "—"}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-muted">Themes</dt>
                        <dd className="text-fg-2">{o?.themes.join(", ") || "—"}</dd>
                      </div>
                    </dl>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="Topic gaps"
              description="Themes competitors cover that none of your pillars do. For each, consider your own angle — based on your expertise and real customer questions."
            />
            <CardBody>
              {gaps.length === 0 ? (
                <p className="text-sm text-muted">Log observations with themes to see gaps.</p>
              ) : (
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {gaps.map(([t, n]) => (
                    <li key={t} className="flex gap-3">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-warning-soft text-warning" aria-hidden>
                        <Lightbulb className="size-3.5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium capitalize">{t}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          Seen on {n} competitor{n > 1 ? "s" : ""}.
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
