"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, ShieldAlert, Sparkles, XCircle } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { GOALS, LANGUAGES, TONES } from "@/lib/content";
import { FORMAT_LABELS, getPlatform } from "@/lib/platforms";
import { MAX_SOURCE_CHARS, MAX_TARGETS, MIN_SOURCE_CHARS, repurposeFormat } from "@/lib/repurpose";
import { cn } from "@/lib/utils";
import { repurposeContent, type RepurposeResult } from "./actions";

type Account = { id: string; platform: string; name: string; isDemo: boolean };
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export function RepurposeForm({
  accounts,
  pillars,
  campaigns,
  defaults,
  ai,
}: {
  accounts: Account[];
  pillars: { id: string; name: string }[];
  campaigns: { id: string; name: string }[];
  defaults: { tone: string; language: string };
  ai: { used: number; limit: number };
}) {
  const [source, setSource] = React.useState("");
  const [selected, setSelected] = React.useState<string[]>(() => accounts.slice(0, Math.min(2, MAX_TARGETS)).map((a) => a.id));
  const [angle, setAngle] = React.useState("");
  const [goal, setGoal] = React.useState("engagement");
  const [tone, setTone] = React.useState(defaults.tone);
  const [language, setLanguage] = React.useState(defaults.language);
  const [pillarId, setPillarId] = React.useState("");
  const [campaignId, setCampaignId] = React.useState("");
  const [results, setResults] = React.useState<RepurposeResult[] | null>(null);
  const { run, pending, fieldErrors } = useAction(repurposeContent, { onSuccess: (r) => setResults((r.data as { results: RepurposeResult[] }).results) });

  const left = Math.max(0, ai.limit - ai.used);
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_TARGETS ? s : [...s, id]));
  const tooShort = source.trim().length < MIN_SOURCE_CHARS;

  if (accounts.length === 0) {
    return (
      <Card>
        <CardBody className="py-10 text-center text-sm text-muted">
          Connect a social account first, then come back to repurpose content for it.{" "}
          <Link href="/app/accounts" className="font-medium text-primary hover:underline">
            Connect an account
          </Link>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <Card>
        <CardHeader title="1 · Your content" description="The AI picks the most useful points for each platform. Facts in this text can be used; anything else becomes a [placeholder]." />
        <CardBody className="space-y-4">
          <Field
            label="Blog post, video script or newsletter"
            htmlFor="rp-source"
            error={fieldErrors.source}
            hint={`${source.trim().length.toLocaleString("en-IN")} / ${MAX_SOURCE_CHARS.toLocaleString("en-IN")} characters · at least ${MIN_SOURCE_CHARS}`}
          >
            <Textarea
              id="rp-source"
              value={source}
              onChange={(e) => setSource(e.target.value.slice(0, MAX_SOURCE_CHARS))}
              className="min-h-64"
              placeholder="Paste your text here…"
            />
          </Field>
          <Field label="Angle" htmlFor="rp-angle" optional hint="e.g. “Focus on the three tips for busy parents”. Leave blank to let the AI pick.">
            <Input id="rp-angle" value={angle} onChange={(e) => setAngle(e.target.value)} maxLength={300} />
          </Field>
        </CardBody>
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader title="2 · Where to post" description={`Choose up to ${MAX_TARGETS} accounts. Each draft uses one AI generation.`} />
          <CardBody className="space-y-2">
            {fieldErrors.accountIds && <p className="text-xs text-danger">{fieldErrors.accountIds[0]}</p>}
            {accounts.map((a) => {
              const on = selected.includes(a.id);
              const disabled = !on && selected.length >= MAX_TARGETS;
              return (
                <label
                  key={a.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-2xl border p-2.5 text-sm transition-colors",
                    on ? "border-primary/40 bg-primary-soft/50" : "border-border hover:bg-subtle",
                    disabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={on} disabled={disabled} onChange={() => toggle(a.id)} />
                  <PlatformIcon platform={a.platform} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-fg">{a.name}</span>
                    <span className="block text-xs text-muted">
                      {getPlatform(a.platform).name} · {FORMAT_LABELS[repurposeFormat(a.platform)]}
                    </span>
                  </span>
                </label>
              );
            })}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="3 · Style" />
          <CardBody className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <Field label="Goal" htmlFor="rp-goal">
              <Select id="rp-goal" value={goal} onChange={(e) => setGoal(e.target.value)}>
                {GOALS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label} — {g.description}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Tone" htmlFor="rp-tone">
              <Select id="rp-tone" value={tone} onChange={(e) => setTone(e.target.value)}>
                {TONES.map((t) => (
                  <option key={t} value={t}>
                    {cap(t)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Language" htmlFor="rp-lang">
              <Select id="rp-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </Select>
            </Field>
            <Field label="Content pillar" htmlFor="rp-pillar" optional>
              <Select id="rp-pillar" value={pillarId} onChange={(e) => setPillarId(e.target.value)}>
                <option value="">None</option>
                {pillars.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            {campaigns.length > 0 && (
              <Field label="Campaign" htmlFor="rp-campaign" optional>
                <Select id="rp-campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                  <option value="">None</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </CardBody>
        </Card>

        <div>
          <Button
            className="w-full"
            size="lg"
            loading={pending}
            disabled={tooShort || selected.length === 0 || selected.length > left}
            onClick={() => {
              setResults(null);
              run({ source, accountIds: selected, angle, goal, tone, language, pillarId: pillarId || null, campaignId: campaignId || null });
            }}
          >
            <Sparkles /> {pending ? "Writing drafts…" : `Create ${selected.length} draft${selected.length === 1 ? "" : "s"}`}
          </Button>
          <p className="mt-2 text-center text-xs text-muted">
            {selected.length > left
              ? `Not enough AI generations left this month (${left}).`
              : tooShort
                ? `Paste at least ${MIN_SOURCE_CHARS} characters to start.`
                : `Uses ${selected.length} of your ${left} AI generations left this month. Drafts are saved, not scheduled.`}
          </p>
        </div>
      </div>

      {results && (
        <Card className="xl:col-span-2">
          <CardHeader title="Your drafts" description="Review each one in the studio, add images where needed, then schedule." />
          <ul className="divide-y divide-border border-t border-border">
            {results.map((r) => (
              <li key={r.accountId} className="flex flex-wrap items-start gap-3 px-5 py-4">
                <PlatformIcon platform={r.platform} size="sm" />
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p className="font-medium text-fg">
                    {getPlatform(r.platform).name} · {r.accountName}
                  </p>
                  {!r.ok ? (
                    <p className="flex items-start gap-1.5 text-danger">
                      <XCircle className="mt-0.5 size-4 shrink-0" /> {r.error}
                    </p>
                  ) : (
                    <>
                      <p className="flex items-start gap-1.5 text-success">
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> Draft created
                      </p>
                      {r.issues.map((m) => (
                        <p key={m} className="flex items-start gap-1.5 text-xs text-fg-2">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" /> {m}
                        </p>
                      ))}
                      {r.flags > 0 && (
                        <p className="flex items-start gap-1.5 text-xs text-fg-2">
                          <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning" /> {r.flags} item{r.flags === 1 ? "" : "s"} to review before publishing
                        </p>
                      )}
                    </>
                  )}
                </div>
                {r.ok && r.id && (
                  <Link href={`/app/studio/${r.id}`} className="inline-flex items-center gap-1 self-center text-sm font-medium text-primary hover:underline">
                    Open draft <ArrowRight className="size-3.5" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
