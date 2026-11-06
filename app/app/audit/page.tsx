import { CheckCircle2, ClipboardCheck, XCircle, TrendingUp, Lightbulb, ListChecks } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { getEntitlements } from "@/lib/billing/entitlements";
import { getPlatform } from "@/lib/platforms";
import { formatDateTime } from "@/lib/utils";
import type { Coverage, Finding, ScoreComponent } from "@/lib/analytics/audit";
import { PageHeader, EmptyState, Progress } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { ConfidenceBadge, DemoNotice, EffortBadge, PriorityBadge, PlatformIcon } from "@/components/domain";
import { UpgradeCard } from "@/components/upgrade-card";
import { ParamSelect } from "@/components/param-select";
import { RunAuditButton } from "./run-button";
import { AiReportCard } from "./ai-report";

export const metadata = { title: "Account audit" };
// The AI report action runs from this page and can take up to a minute.
export const maxDuration = 60;

const MANUAL_CHECKS = [
  "Bio says who you help and what you offer in one line",
  "Profile photo is clear at small sizes (logo or face)",
  "Bio link goes to a page with one clear next step (use a tracked link)",
  "Contact options (WhatsApp, call, email) are set where the platform allows",
  "Highlights / featured section covers services, prices or FAQs",
];

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  const ctx = await requireWorkspace("analytics.view");
  const sp = await searchParams;
  const ent = await getEntitlements(ctx.workspace.id);
  const accounts = await db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: { not: "disconnected" } }, orderBy: { createdAt: "asc" } });
  const account = accounts.find((a) => a.id === sp.account) ?? accounts[0];

  const header = (
    <PageHeader
      title="Account audit"
      description="What's working, what to improve, and the evidence behind each finding. Scores are a guide built from transparent components — not a definitive rating."
      actions={
        account && (
          <>
            {accounts.length > 1 && <ParamSelect name="account" value={account.id} label="Choose account" options={accounts.map((a) => ({ value: a.id, label: `${getPlatform(a.platform).name} · ${a.displayName}` }))} />}
            {ctx.can("insights.manage") && ent.has("audit") && <RunAuditButton accountId={account.id} />}
          </>
        )
      }
    />
  );

  if (!ent.has("audit")) return <>{header}<UpgradeCard feature="audit" /></>;
  if (!account) {
    return (
      <>
        {header}
        <Card>
          <EmptyState icon={ClipboardCheck} title="Connect an account to audit" description="The audit analyses your recent posts, consistency, formats, topics and conversion path." action={<ButtonLink href="/app/accounts">Connect an account</ButtonLink>} />
        </Card>
      </>
    );
  }

  const [reports, aiReport] = await Promise.all([
    db.auditReport.findMany({ where: { workspaceId: ctx.workspace.id, socialAccountId: account.id }, orderBy: { generatedAt: "desc" }, take: 6 }),
    db.accountReport.findFirst({ where: { workspaceId: ctx.workspace.id, socialAccountId: account.id }, orderBy: { generatedAt: "desc" } }),
  ]);
  const latest = reports[0];
  const aiCard = <AiReportCard accountId={account.id} accountName={account.displayName} latest={aiReport} timeZone={ctx.workspace.timezone} canRun={ctx.can("insights.manage")} />;

  if (!latest) {
    return (
      <>
        {header}
        {account.isDemo && <DemoNotice />}
        {aiCard}
        <Card>
          <EmptyState
            icon={ClipboardCheck}
            title={`No audit yet for ${account.displayName}`}
            description="Run an audit to analyse the last 90 days. It takes a few seconds and adds prioritised actions to your plan."
            action={ctx.can("insights.manage") ? <RunAuditButton accountId={account.id} primary /> : undefined}
          />
        </Card>
      </>
    );
  }

  const report = parseJson<{ summary: string; findings: Finding[]; periodDays: number; postCount: number }>(latest.reportJson, { summary: "", findings: [], periodDays: 90, postCount: 0 });
  const components = parseJson<ScoreComponent[]>(latest.scoreComponents, []);
  const coverage = parseJson<Coverage[]>(latest.dataCoverage, []);
  const strengths = report.findings.filter((f) => f.kind === "strength");
  const opportunities = report.findings.filter((f) => f.kind === "opportunity");
  const scoreTone = (s: number) => (s >= 70 ? "success" : s >= 45 ? "warning" : "danger") as "success" | "warning" | "danger";

  return (
    <>
      {header}
      {latest.source === "demo" && <DemoNotice>This audit was generated from a demo account's sample data.</DemoNotice>}
      {aiCard}

      {/* Score and opportunities first: the page answers "what should I do?" before the methodology. */}
      <div className="mb-6 grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <PlatformIcon platform={account.platform} size="lg" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{account.displayName}</p>
              <p className="text-xs text-muted">Audited {formatDateTime(latest.generatedAt, ctx.workspace.timezone)}</p>
            </div>
          </div>
          <div className="mt-6 flex items-end gap-2">
            <span className="text-5xl font-semibold tracking-tight tabular">{latest.overallScore ?? "—"}</span>
            <span className="mb-1.5 text-sm text-muted">/ 100</span>
          </div>
          <p className="mt-1 text-xs text-muted">
            Weighted average of the components that have data —{" "}
            <a href="#score-components" className="underline underline-offset-2 hover:text-fg">
              see score components
            </a>
            .
          </p>
          <p className="mt-4 text-sm text-fg-2">{report.summary}</p>
          {reports.length > 1 && (
            <div className="mt-5 border-t border-border pt-4">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                <TrendingUp className="size-3.5" /> Previous audits
              </p>
              <ul className="space-y-1 text-xs">
                {reports.slice(1).map((r) => (
                  <li key={r.id} className="flex justify-between text-fg-2">
                    <span>{formatDateTime(r.generatedAt, ctx.workspace.timezone)}</span>
                    <span className="font-medium tabular">{r.overallScore ?? "—"}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Opportunities"
            description="Prioritised. Each one is in your action plan."
            action={
              <ButtonLink href="/app/plan" variant="link" size="sm">
                <ListChecks /> Open action plan
              </ButtonLink>
            }
          />
          <CardBody className="space-y-3">
            {opportunities.length === 0 ? <p className="text-sm text-muted">No clear opportunities found from the available data.</p> : opportunities.map((f) => <FindingCard key={f.key} f={f} />)}
          </CardBody>
        </Card>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-2 xl:items-start">
        <Card>
          <CardHeader title="Strengths" description="Keep doing these." />
          <CardBody className="space-y-3">
            {strengths.length === 0 ? <p className="text-sm text-muted">Not enough evidence to call out strengths yet.</p> : strengths.map((f) => <FindingCard key={f.key} f={f} />)}
          </CardBody>
        </Card>
        <Card id="score-components" className="scroll-mt-20">
          <CardHeader title="Score components & methodology" description="Each component is scored 0–100 from your own data. Components without data are excluded rather than guessed." />
          <CardBody>
            <ul className="space-y-4">
              {components.map((c) => (
                <li key={c.key}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">
                      {c.label} <span className="text-xs font-normal text-muted">· weight {Math.round(c.weight * 100)}%</span>
                    </span>
                    <span className="text-sm tabular">{c.score === null ? <Badge>No data</Badge> : c.score}</span>
                  </div>
                  {c.score !== null && <Progress value={c.score} tone={scoreTone(c.score)} />}
                  <p className="mt-1.5 text-[13px] text-fg-2">{c.detail}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    <span className="font-medium">How it's scored:</span> {c.method}
                  </p>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader title="Data coverage" description="What this audit could and couldn't see." />
          <CardBody>
            <ul className="space-y-2.5">
              {coverage.map((c) => (
                <li key={c.item} className="flex items-start gap-2.5 text-sm">
                  {c.available ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-faint" />}
                  <span>
                    <span className="font-medium text-fg">{c.item}</span>
                    <span className="block text-xs text-muted">{c.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Profile checklist" description="Check these manually — most platforms don't expose bio details through their APIs." tip="We don't scrape profiles. These checks are for you to review." />
          <CardBody>
            <ul className="space-y-2.5">
              {MANUAL_CHECKS.map((c) => (
                <li key={c} className="flex items-start gap-2.5 text-sm text-fg-2">
                  <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
                  {c}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function FindingCard({ f }: { f: Finding }) {
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="mb-2 flex flex-wrap gap-1.5">
        {f.kind === "opportunity" && <PriorityBadge level={f.priority} />}
        {f.kind === "opportunity" && <EffortBadge level={f.effort} />}
        <ConfidenceBadge level={f.confidence} />
      </div>
      <p className="font-medium text-fg">{f.title}</p>
      <ul className="mt-2 space-y-1 text-[13px] text-fg-2">
        {f.evidence.map((e) => (
          <li key={e} className="flex gap-2">
            <span className="mt-2 size-1 shrink-0 rounded-full bg-faint" />
            {e}
          </li>
        ))}
      </ul>
      <p className="mt-2.5 text-[13px]">
        <span className="font-medium text-fg">Next step:</span> <span className="text-fg-2">{f.action}</span>
      </p>
      {f.kind === "opportunity" && <p className="mt-1 text-xs text-muted">Expected: {f.expectedImpact}</p>}
    </div>
  );
}
