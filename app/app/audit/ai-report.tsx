import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, Sparkles, XCircle } from "lucide-react";
import { parseJson } from "@/lib/json";
import { formatDateTime } from "@/lib/utils";
import { AREA_LABELS, type AccountReportData, type ReportPoint } from "@/lib/account-report";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DemoNotice } from "@/components/domain";
import { AccountReportButton } from "./run-button";

type Saved = { reportJson: string; generatedAt: Date; method: string; isDemo: boolean };

/** The AI account report card: measured findings with their sources, and clearly labelled AI recommendations. */
export function AiReportCard({ accountId, accountName, latest, timeZone, canRun }: { accountId: string; accountName: string; latest: Saved | null; timeZone: string; canRun: boolean }) {
  const r = latest ? parseJson<AccountReportData | null>(latest.reportJson, null) : null;
  return (
    <Card className="mb-6">
      <CardHeader
        title="AI account report"
        description={
          r && latest
            ? `${latest.method === "ai" ? "Written by AI" : "Built without AI"} from ${accountName}'s last 90 days · ${formatDateTime(latest.generatedAt, timeZone)}`
            : `An AI-written review of ${accountName}: what works, what doesn't, and what to try next. Every number comes from your data.`
        }
        action={canRun ? <AccountReportButton accountId={accountId} primary={!r} label={r ? "Refresh report" : "Analyse with AI"} /> : undefined}
      />
      {r && latest ? (
        <CardBody className="space-y-6">
          {latest.isDemo && <DemoNotice className="mb-0">This report was written from a demo account's sample data.</DemoNotice>}
          {r.method === "template" && (
            <p className="flex items-start gap-2 text-[13px] text-fg-2">
              <Info className="mt-0.5 size-4 shrink-0 text-info" /> AI isn't set up in this environment, so this lists your measured data and audit findings without AI analysis.
            </p>
          )}
          {r.overview && <p className="text-[15px] leading-relaxed text-fg">{r.overview}</p>}
          {(r.brandIdentity || r.audience) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {r.brandIdentity && <Prose title="Brand identity" text={r.brandIdentity} />}
              {r.audience && <Prose title="Audience" text={r.audience} />}
            </div>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <PointList title="What works" icon={<CheckCircle2 className="size-4 text-success" />} points={r.whatWorks} empty="Not enough evidence to call out what works yet." />
            <PointList title="What doesn't" icon={<XCircle className="size-4 text-danger" />} points={r.whatDoesnt} empty="No clear weak spots in the data." />
          </div>
          {r.recommendations.length > 0 && (
            <section>
              {r.method === "ai" ? (
                <>
                  <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
                    Recommendations <Badge tone="primary"><Sparkles className="size-3" /> AI recommendation</Badge>
                  </h3>
                  <p className="mb-3 text-xs text-muted">Suggestions to test, based on the sources shown. Not guaranteed results.</p>
                </>
              ) : (
                <>
                  <h3 className="mb-2 text-sm font-semibold text-fg">Where to look first</h3>
                  <p className="mb-3 text-xs text-muted">Measured data for each area. Run the report again once AI is set up for written recommendations.</p>
                </>
              )}
              <ul className="space-y-3">
                {r.recommendations.map((p, i) => (
                  <li key={i} className="rounded-lg border border-border p-3">
                    <p className="text-xs font-medium tracking-wide text-muted uppercase">{AREA_LABELS[p.area]}</p>
                    <p className="mt-1 text-sm text-fg">{p.text}</p>
                    <Sources sources={p.sources} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.dataGaps.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-fg">Missing or limited data</h3>
              <ul className="space-y-1.5">
                {r.dataGaps.map((g, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] text-fg-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" /> {g}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.removed > 0 && (
            <p className="text-xs text-muted">
              {r.removed} AI statement{r.removed === 1 ? " was" : "s were"} left out because {r.removed === 1 ? "it used" : "they used"} numbers that aren't in your data.
            </p>
          )}
        </CardBody>
      ) : null}
    </Card>
  );
}

function Prose({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold text-fg">{title}</h3>
      <p className="text-[13px] leading-relaxed text-fg-2">{text}</p>
    </div>
  );
}

function PointList({ title, icon, points, empty }: { title: string; icon: React.ReactNode; points: ReportPoint[]; empty: string }) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
        {icon} {title}
      </h3>
      {points.length === 0 ? (
        <p className="text-[13px] text-muted">{empty}</p>
      ) : (
        <ul className="space-y-3">
          {points.map((p, i) => (
            <li key={i} className="text-[13px] text-fg-2">
              {p.text}
              <Sources sources={p.sources} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Sources({ sources }: { sources: ReportPoint["sources"] }) {
  if (!sources.length) return null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      Based on:
      {sources.map((s) => (
        <Link key={s.id} href={s.href} className="underline underline-offset-2 hover:text-fg">
          {s.title}
        </Link>
      ))}
    </p>
  );
}
