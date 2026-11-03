"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, CalendarClock, Check, CheckCircle2, ChevronDown, Copy, ExternalLink, History, ImagePlus, MoreHorizontal,
  RefreshCw, Send, Sparkles, Trash2, Undo2, WandSparkles, X, XCircle, CopyPlus, Ban, ShieldAlert, Info, Clock,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, ConfirmDialog } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Segmented, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { Progress } from "@/components/ui/misc";
import { TagInput } from "@/components/tag-input";
import { MediaThumb, MediaUploader, mediaMeta, type MediaItem } from "@/components/media";
import { PostPreview } from "@/components/post-preview";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { FORMAT_LABELS, getPlatform, platformList, type Format } from "@/lib/platforms";
import { GOALS, LANGUAGES, TONES, statusMeta } from "@/lib/content";
import { composeCaption, validateForPlatform } from "@/lib/ai/review";
import { formatInZone, timeZoneLabel, utcToZonedWallTime, zonedWallTimeToUtc } from "@/lib/time";
import { cn, relativeTime } from "@/lib/utils";
import {
  approveContent, cancelContent, deleteContent, duplicateContent, generateDraft, markPublished, publishNow, rejectContent,
  restoreVersion, retryPublish, saveContent, scheduleContent, submitForReview, unscheduleContent, addComment,
} from "../content/actions";

export type StudioAccount = { id: string; platform: string; name: string; username: string; isDemo: boolean; status: string; timezone: string; publishingVerified: boolean };
export type StudioOptions = {
  accounts: StudioAccount[];
  pillars: { id: string; name: string; color: string }[];
  campaigns: { id: string; name: string }[];
  brand: { tone: string; languages: string[]; ctaPreferences: string[]; profileComplete: boolean };
  media: MediaItem[];
  timezone: string;
  requireApproval: boolean;
  can: { create: boolean; approve: boolean; publish: boolean };
  emailVerified: boolean;
  ai: { provider: "anthropic" | "offline-template"; used: number; limit: number };
  bestTimes: { day: number; startHour: number; label: string; confidence: string }[];
};
export type StudioItem = {
  id: string;
  status: string;
  socialAccountId: string | null;
  campaignId: string | null;
  contentPillarId: string | null;
  title: string;
  goal: string;
  format: string;
  hook: string;
  caption: string;
  script: string;
  cta: string;
  hashtags: string[];
  altText: string;
  mediaAssetIds: string[];
  reviewFlags: string[];
  aiAssisted: boolean;
  scheduledAt: string | null;
  publishedAt: string | null;
  publishedUrl: string | null;
  simulated: boolean;
  publishMode: string;
  reminder: { reminderSentAt?: string; reason?: string };
  lastError: string | null;
  rejectionReason: string | null;
  createdById: string;
  versions: { versionNumber: number; createdAt: string; by: string }[];
  activities: { id: string; action: string; note: string; by: string; createdAt: string }[];
};
export type StudioPrefill = { topic?: string; pillarId?: string; format?: string; goal?: string; accountId?: string; date?: string; title?: string };

type Field = "hook" | "caption" | "script" | "cta" | "hashtags" | "altText";
const VIDEO_FORMATS = ["reel", "short", "video", "story"];

function routeFor(account: StudioAccount | undefined, format: string) {
  if (!account) return { mode: "none" as const, text: "Choose an account to schedule this post." };
  const meta = getPlatform(account.platform);
  if (account.status !== "connected") return { mode: "blocked" as const, text: "This account needs to be reconnected before publishing." };
  if (account.isDemo) return { mode: "simulated" as const, text: "Demo account: publishing is simulated. Nothing is sent to a platform." };
  if (!account.publishingVerified || !meta.apiPublishFormats.includes(format as Format))
    return { mode: "reminder" as const, text: `At the scheduled time you'll get a reminder with everything ready to post on ${meta.name}, then mark it as published.` };
  return { mode: "direct" as const, text: `Published automatically to ${meta.name} via the official API. We only mark it published once ${meta.name} confirms.` };
}

function nextOccurrence(day: number, hour: number, timeZone: string) {
  const now = new Date();
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getTime() + i * 86400_000);
    const wall = utcToZonedWallTime(d, timeZone).slice(0, 10);
    const candidate = zonedWallTimeToUtc(`${wall}T${String(hour).padStart(2, "0")}:00`, timeZone);
    const weekday = new Date(`${wall}T12:00:00Z`).getUTCDay();
    if (weekday === day && candidate.getTime() > now.getTime() + 15 * 60_000) return utcToZonedWallTime(candidate, timeZone);
  }
  return "";
}

export function Studio({ options, item, prefill = {} }: { options: StudioOptions; item: StudioItem | null; prefill?: StudioPrefill }) {
  const router = useRouter();
  const firstAccount = options.accounts.find((a) => a.id === (item?.socialAccountId ?? prefill.accountId)) ?? (item ? undefined : options.accounts.find((a) => a.status === "connected"));
  const readOnly = !options.can.create || (item ? ["published", "publishing"].includes(item.status) : false);

  // --- Content state
  const [accountId, setAccountId] = React.useState<string>(firstAccount?.id ?? "");
  const [platformOnly, setPlatformOnly] = React.useState<string>(firstAccount?.platform ?? "instagram");
  const account = options.accounts.find((a) => a.id === accountId);
  const platform = getPlatform(account?.platform ?? platformOnly);
  const [c, setC] = React.useState({
    title: item?.title ?? prefill.title ?? "",
    goal: item?.goal ?? prefill.goal ?? "engagement",
    format: (item?.format ?? (prefill.format && platform.formats.includes(prefill.format as Format) ? prefill.format : platform.formats[0])) as string,
    pillarId: item?.contentPillarId ?? prefill.pillarId ?? "",
    campaignId: item?.campaignId ?? "",
    hook: item?.hook ?? "",
    caption: item?.caption ?? "",
    script: item?.script ?? "",
    cta: item?.cta ?? "",
    hashtags: item?.hashtags ?? [],
    altText: item?.altText ?? "",
    mediaAssetIds: item?.mediaAssetIds ?? [],
    reviewFlags: item?.reviewFlags ?? [],
    aiAssisted: item?.aiAssisted ?? false,
  });
  const [dirty, setDirty] = React.useState(!item && !!prefill.topic);
  const set = <K extends keyof typeof c>(k: K, v: (typeof c)[K]) => {
    setC((s) => ({ ...s, [k]: v }));
    setDirty(true);
  };
  React.useEffect(() => {
    if (!platform.formats.includes(c.format as Format)) setC((s) => ({ ...s, format: platform.formats[0]! }));
  }, [platform.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warn before leaving with unsaved changes.
  React.useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // --- Brief state
  const [brief, setBrief] = React.useState({
    // Ideas from the planner carry their angle in the title; reuse it so "Generate" works right away.
    topic: prefill.topic ?? (item && !item.caption ? item.title : ""),
    tone: options.brand.tone,
    language: options.brand.languages[0] ?? "English",
    length: "medium" as "short" | "medium" | "long",
    cta: options.brand.ctaPreferences[0] ?? "",
    include: "",
    exclude: "",
  });
  const [advanced, setAdvanced] = React.useState(false);
  const [rationale, setRationale] = React.useState<{ rationale: string; platformNotes: string } | null>(null);
  const [aiUsage, setAiUsage] = React.useState({ used: options.ai.used, limit: options.ai.limit });
  const [undo, setUndo] = React.useState<typeof c | null>(null);
  const [regenField, setRegenField] = React.useState<Field | null>(null);

  const gen = useAction(generateDraft);
  const save = useAction(saveContent);
  const mediaById = new Map(options.media.map((m) => [m.id, m]));
  const [extraMedia, setExtraMedia] = React.useState<MediaItem[]>([]);
  extraMedia.forEach((m) => mediaById.set(m.id, m));
  const selectedMedia = c.mediaAssetIds.map((id) => mediaById.get(id)).filter(Boolean) as MediaItem[];

  const validations = validateForPlatform({ platform: platform.id, format: c.format, hook: c.hook, caption: c.caption, cta: c.cta, hashtags: c.hashtags, mediaCount: selectedMedia.length });
  const errors = validations.filter((v) => v.level === "error");
  const fullText = composeCaption(c);
  const route = routeFor(account, c.format);

  const generate = async (fields?: Field[]) => {
    if (brief.topic.trim().length < 3) {
      toast.error("Describe the topic first (step 1).");
      document.getElementById("topic")?.focus();
      return;
    }
    if (fields) setRegenField(fields[0]!);
    const r = await gen.run({
      platform: platform.id,
      socialAccountId: accountId || null,
      format: c.format as Format,
      goal: c.goal,
      pillarId: c.pillarId || null,
      topic: brief.topic,
      tone: brief.tone,
      language: brief.language,
      length: brief.length,
      cta: brief.cta,
      include: brief.include,
      exclude: brief.exclude,
      fields,
    });
    setRegenField(null);
    if (!r?.ok || !r.data) return;
    const d = r.data;
    const g = d.content;
    setUndo(c);
    setC((s) => {
      const next = { ...s, aiAssisted: true, reviewFlags: g.reviewFlags };
      const want = (f: Field) => !fields || fields.includes(f);
      if (want("hook")) next.hook = g.hook;
      if (want("caption")) next.caption = g.caption;
      if (want("script")) next.script = g.script;
      if (want("cta")) next.cta = g.cta;
      if (want("altText")) next.altText = g.altText;
      if (want("hashtags")) next.hashtags = g.hashtags.map((h) => h.replace(/^#/, "").replace(/\s+/g, ""));
      if (!s.title && !fields) next.title = brief.topic.slice(0, 80);
      return next;
    });
    setRationale({ rationale: g.rationale, platformNotes: g.platformNotes });
    if (d.usage.limit) setAiUsage({ used: d.usage.used, limit: d.usage.limit });
    setDirty(true);
    toast.success(fields ? "Updated." : "Draft generated — review and edit before publishing.");
  };

  const persist = async (): Promise<string | null> => {
    if (!dirty && item) return item.id;
    const r = await save.run({
      id: item?.id,
      socialAccountId: accountId || null,
      campaignId: c.campaignId || null,
      contentPillarId: c.pillarId || null,
      title: c.title,
      goal: c.goal,
      format: c.format as Format,
      hook: c.hook,
      caption: c.caption,
      script: VIDEO_FORMATS.includes(c.format) ? c.script : "",
      cta: c.cta,
      hashtags: c.hashtags,
      altText: c.altText,
      mediaAssetIds: c.mediaAssetIds,
      aiAssisted: c.aiAssisted,
      reviewFlags: c.reviewFlags,
    });
    if (!r?.ok) return null;
    const data = r.data as { id: string; reviewFlags: string[] };
    setC((s) => ({ ...s, reviewFlags: data.reviewFlags }));
    setDirty(false);
    if (!item) router.replace(`/app/studio/${data.id}`);
    else router.refresh();
    return data.id;
  };

  return (
    <div>
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <Link href="/app/calendar?view=list" className="text-xs font-medium text-muted hover:text-fg">
              Content
            </Link>
            <span className="text-xs text-faint">/</span>
            {item ? <StatusBadge status={item.status} /> : <Badge>New post</Badge>}
            {c.aiAssisted && (
              <Tooltip content="Created with AI assistance. Review everything before publishing.">
                <span>
                  <Badge tone="primary">
                    <Sparkles className="size-3" /> AI-assisted
                  </Badge>
                </span>
              </Tooltip>
            )}
            {dirty && !readOnly && <span className="text-xs text-muted">Unsaved changes</span>}
          </div>
          <h1 className="truncate text-xl font-semibold tracking-tight">{c.title || (item ? "Untitled post" : "Create a post")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {undo && !readOnly && (
            <Button variant="ghost" size="sm" onClick={() => { setC(undo); setUndo(null); setDirty(true); }}>
              <Undo2 /> Undo generation
            </Button>
          )}
          {!readOnly && (
            <Button variant="secondary" loading={save.pending} onClick={() => persist()} disabled={!dirty && !!item}>
              {item ? "Save changes" : "Save draft"}
            </Button>
          )}
          {item && <ItemMenu item={item} />}
        </div>
      </div>

      {item?.rejectionReason && item.status === "draft" && (
        <Banner tone="warning" icon={AlertTriangle} title="Changes requested">
          {item.rejectionReason}
        </Banner>
      )}
      {item?.status === "failed" && item.lastError && (
        <Banner tone="danger" icon={XCircle} title="Publishing failed">
          {item.lastError}
        </Banner>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* LEFT: brief, content, media */}
        <div className="min-w-0 space-y-6">
          {!readOnly && (
            <Card>
              <CardHeader
                title={<span className="flex items-center gap-2"><Step n={1} /> Brief</span>}
                description="Tell the AI what this post is for. It uses your brand profile as context."
                action={
                  !options.brand.profileComplete && (
                    <Link href="/app/brand" className="text-xs font-medium text-primary hover:underline">
                      Complete brand profile
                    </Link>
                  )
                }
              />
              <CardBody className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Account" htmlFor="account">
                    <Select id="account" value={accountId} onChange={(e) => { setAccountId(e.target.value); setDirty(true); }}>
                      <option value="">No account yet — pick a platform</option>
                      {options.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {getPlatform(a.platform).name} · {a.name}
                          {a.status !== "connected" ? " (reconnect needed)" : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {!accountId ? (
                    <Field label="Platform" htmlFor="platform">
                      <Select id="platform" value={platformOnly} onChange={(e) => setPlatformOnly(e.target.value)}>
                        {platformList.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ) : (
                    <Field label="Format" htmlFor="format">
                      <Select id="format" value={c.format} onChange={(e) => set("format", e.target.value)}>
                        {platform.formats.map((f) => (
                          <option key={f} value={f}>
                            {FORMAT_LABELS[f]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  {!accountId && (
                    <Field label="Format" htmlFor="format2">
                      <Select id="format2" value={c.format} onChange={(e) => set("format", e.target.value)}>
                        {platform.formats.map((f) => (
                          <option key={f} value={f}>
                            {FORMAT_LABELS[f]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  <Field label="Goal" htmlFor="goal">
                    <Select id="goal" value={c.goal} onChange={(e) => set("goal", e.target.value)}>
                      {GOALS.map((g) => (
                        <option key={g.value} value={g.value}>
                          {g.label} — {g.description}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Content pillar" htmlFor="pillar" tip="Pillars are recurring themes. Tagging posts lets analytics compare topics.">
                    <Select id="pillar" value={c.pillarId} onChange={(e) => set("pillarId", e.target.value)}>
                      <option value="">None</option>
                      {options.pillars.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Topic" htmlFor="topic" hint="One or two sentences. Include any facts you want used — the AI won't invent them.">
                  <Textarea
                    id="topic"
                    className="min-h-20"
                    value={brief.topic}
                    onChange={(e) => setBrief({ ...brief, topic: e.target.value })}
                    placeholder="e.g. Our new weekend brunch menu launches Saturday; highlight the three vegan dishes"
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Tone" htmlFor="tone">
                    <Select id="tone" value={brief.tone} onChange={(e) => setBrief({ ...brief, tone: e.target.value })}>
                      {TONES.map((t) => (
                        <option key={t} value={t}>
                          {t[0]!.toUpperCase() + t.slice(1)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Language" htmlFor="lang">
                    <Select id="lang" value={brief.language} onChange={(e) => setBrief({ ...brief, language: e.target.value })}>
                      {[...new Set([...options.brand.languages, ...LANGUAGES])].map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Length">
                    <Segmented
                      value={brief.length}
                      onChange={(length) => setBrief({ ...brief, length })}
                      options={[{ value: "short", label: "Short" }, { value: "medium", label: "Medium" }, { value: "long", label: "Long" }]}
                      className="w-full [&>button]:flex-1 [&>button]:justify-center"
                    />
                  </Field>
                </div>
                <button type="button" onClick={() => setAdvanced((a) => !a)} className="flex items-center gap-1 text-[13px] font-medium text-muted hover:text-fg" aria-expanded={advanced}>
                  <ChevronDown className={cn("size-4 transition-transform", advanced && "rotate-180")} /> Call to action & constraints
                </button>
                {advanced && (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Call to action" htmlFor="bcta">
                      <Input id="bcta" list="cta-options" value={brief.cta} onChange={(e) => setBrief({ ...brief, cta: e.target.value })} />
                      <datalist id="cta-options">
                        {options.brand.ctaPreferences.map((x) => (
                          <option key={x} value={x} />
                        ))}
                      </datalist>
                    </Field>
                    <Field label="Must include" htmlFor="inc" optional>
                      <Input id="inc" value={brief.include} onChange={(e) => setBrief({ ...brief, include: e.target.value })} placeholder="e.g. opening hours" />
                    </Field>
                    <Field label="Must avoid" htmlFor="exc" optional>
                      <Input id="exc" value={brief.exclude} onChange={(e) => setBrief({ ...brief, exclude: e.target.value })} placeholder="e.g. prices" />
                    </Field>
                  </div>
                )}
                <div className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 text-xs text-muted">
                    <div className="flex items-center gap-2">
                      <span>
                        AI generations this month: <span className="font-medium text-fg tabular">{aiUsage.used}</span> / {aiUsage.limit}
                      </span>
                    </div>
                    <Progress value={(aiUsage.used / Math.max(1, aiUsage.limit)) * 100} className="mt-1.5 w-40" tone={aiUsage.used / aiUsage.limit > 0.9 ? "warning" : "primary"} />
                    {options.ai.provider === "offline-template" && (
                      <p className="mt-1.5 flex items-center gap-1 text-warning">
                        <Info className="size-3" /> Offline template mode — no AI provider configured in this environment.
                      </p>
                    )}
                  </div>
                  <Button onClick={() => generate()} loading={gen.pending && !regenField} disabled={gen.pending}>
                    <WandSparkles /> {c.caption || c.hook ? "Regenerate all" : "Generate draft"}
                  </Button>
                </div>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2">{!readOnly && <Step n={2} />} Content</span>}
              description="Everything is editable. Regenerate individual parts without losing the rest."
            />
            <CardBody className="space-y-4">
              <fieldset disabled={readOnly} className="space-y-4">
                <Field label="Internal title" htmlFor="title" hint="Only visible to your team.">
                  <Input id="title" value={c.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Brunch launch — teaser" />
                </Field>
                <RegenField label="Hook" field="hook" onRegen={generate} busy={regenField === "hook"} readOnly={readOnly} tip="The first line people see. It decides whether they keep reading.">
                  <Input id="hook" value={c.hook} onChange={(e) => set("hook", e.target.value)} />
                </RegenField>
                <RegenField
                  label="Caption"
                  field="caption"
                  onRegen={generate}
                  busy={regenField === "caption"}
                  readOnly={readOnly}
                  counter={<span className={cn("tabular", fullText.length > platform.captionLimit ? "text-danger" : "text-muted")}>{fullText.length.toLocaleString("en-IN")} / {platform.captionLimit.toLocaleString("en-IN")}</span>}
                >
                  <Textarea id="caption" className="min-h-40" value={c.caption} onChange={(e) => set("caption", e.target.value)} />
                </RegenField>
                {VIDEO_FORMATS.includes(c.format) && (
                  <RegenField label="Video script" field="script" onRegen={generate} busy={regenField === "script"} readOnly={readOnly}>
                    <Textarea id="script" className="min-h-28 font-mono text-[13px]" value={c.script} onChange={(e) => set("script", e.target.value)} />
                  </RegenField>
                )}
                <RegenField label="Call to action" field="cta" onRegen={generate} busy={regenField === "cta"} readOnly={readOnly}>
                  <Input id="cta" value={c.cta} onChange={(e) => set("cta", e.target.value)} />
                </RegenField>
                <RegenField
                  label="Hashtags"
                  field="hashtags"
                  onRegen={generate}
                  busy={regenField === "hashtags"}
                  readOnly={readOnly}
                  counter={<span className="text-muted tabular">{c.hashtags.length} · {platform.recommendedHashtags[0]}–{platform.recommendedHashtags[1]} recommended</span>}
                >
                  <TagInput id="hashtags" value={c.hashtags} onChange={(v) => set("hashtags", v.map((h) => h.replace(/^#/, "").replace(/\s+/g, "")))} prefix="#" max={platform.hashtagLimit} placeholder="Add a hashtag" />
                </RegenField>
                <RegenField label="Alt text" field="altText" onRegen={generate} busy={regenField === "altText"} readOnly={readOnly} tip="Describes your image for people using screen readers.">
                  <Textarea id="altText" className="min-h-16" value={c.altText} onChange={(e) => set("altText", e.target.value)} />
                </RegenField>
              </fieldset>

              {c.reviewFlags.length > 0 && (
                <div className="rounded-lg border border-warning/25 bg-warning-soft p-3.5">
                  <p className="flex items-center gap-2 text-sm font-medium text-warning">
                    <ShieldAlert className="size-4" /> Review before publishing
                  </p>
                  <ul className="mt-2 space-y-1 text-[13px] text-fg-2">
                    {c.reviewFlags.map((f) => (
                      <li key={f} className="flex gap-2">
                        <span className="mt-2 size-1 shrink-0 rounded-full bg-warning" />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {rationale && (
                <div className="rounded-lg border border-border bg-subtle p-3.5 text-[13px] text-fg-2">
                  <p className="font-medium text-fg">Why this angle</p>
                  <p className="mt-1">{rationale.rationale}</p>
                  {rationale.platformNotes && <p className="mt-2 text-muted">Tip: {rationale.platformNotes}</p>}
                </div>
              )}
            </CardBody>
          </Card>

          <MediaCard
            readOnly={readOnly}
            selected={selectedMedia}
            library={[...extraMedia, ...options.media.filter((m) => !extraMedia.some((e) => e.id === m.id))]}
            onChange={(ids) => set("mediaAssetIds", ids)}
            onUploaded={(m) => setExtraMedia((s) => [m, ...s])}
          />
        </div>

        {/* RIGHT: preview, checks, publish */}
        <div className="space-y-6 xl:sticky xl:top-20 xl:self-start">
          <Card>
            <CardHeader
              title="Preview"
              description="Approximate — platforms render slightly differently on each device."
              action={<PlatformIcon platform={platform.id} size="sm" />}
            />
            <CardBody>
              <PostPreview
                platform={platform.id}
                format={c.format}
                accountName={account?.name.replace(" (demo)", "") ?? "Your account"}
                username={account?.username ?? "youraccount"}
                hook={c.hook}
                caption={c.caption}
                cta={c.cta}
                hashtags={c.hashtags}
                media={selectedMedia}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Checks" description={`${platform.name} · ${FORMAT_LABELS[c.format as Format] ?? c.format}`} />
            <CardBody>
              {validations.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-success">
                  <CheckCircle2 className="size-4" /> Ready for {platform.name}
                </p>
              ) : (
                <ul className="space-y-2">
                  {validations.map((v) => (
                    <li key={v.message} className="flex gap-2 text-[13px]">
                      {v.level === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-danger" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
                      <span className="text-fg-2">{v.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          <PublishPanel
            item={item}
            options={options}
            route={route}
            account={account}
            errors={errors.length}
            dirty={dirty}
            campaignId={c.campaignId}
            setCampaignId={(v) => set("campaignId", v)}
            persist={persist}
            text={fullText}
          />

          {item && <HistoryCard item={item} readOnly={readOnly} />}
        </div>
      </div>
    </div>
  );
}

function Step({ n }: { n: number }) {
  return <span className="flex size-5 items-center justify-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">{n}</span>;
}

function Banner({ tone, icon: Icon, title, children }: { tone: "warning" | "danger"; icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <div className={cn("mb-5 flex gap-3 rounded-lg border px-4 py-3 text-sm", tone === "warning" ? "border-warning/25 bg-warning-soft text-warning" : "border-danger/20 bg-danger-soft text-danger")}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 text-fg-2">{children}</p>
      </div>
    </div>
  );
}

function RegenField({
  label,
  field,
  onRegen,
  busy,
  readOnly,
  counter,
  tip,
  children,
}: {
  label: string;
  field: Field;
  onRegen: (fields: Field[]) => void;
  busy: boolean;
  readOnly: boolean;
  counter?: React.ReactNode;
  tip?: string;
  children: React.ReactNode;
}) {
  return (
    <Field label={label} htmlFor={field} tip={tip}>
      {children}
      <div className="flex items-center justify-between text-xs">
        {!readOnly ? (
          <button type="button" onClick={() => onRegen([field])} disabled={busy} className="inline-flex items-center gap-1 font-medium text-muted hover:text-primary disabled:opacity-60">
            <RefreshCw className={cn("size-3", busy && "animate-spin")} /> {busy ? "Regenerating…" : `Regenerate ${label.toLowerCase()}`}
          </button>
        ) : (
          <span />
        )}
        {counter}
      </div>
    </Field>
  );
}

function MediaCard({
  selected,
  library,
  readOnly,
  onChange,
  onUploaded,
}: {
  selected: MediaItem[];
  library: MediaItem[];
  readOnly: boolean;
  onChange: (ids: string[]) => void;
  onUploaded: (m: MediaItem) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<string[]>([]);
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2">{!readOnly && <Step n={3} />} Media</span>}
        description="Images or video for this post. The first item is the cover."
        action={
          !readOnly && (
            <Button size="sm" variant="secondary" onClick={() => { setPicked(selected.map((s) => s.id)); setOpen(true); }}>
              <ImagePlus /> Add media
            </Button>
          )
        }
      />
      <CardBody>
        {selected.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted">No media attached.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {selected.map((m, i) => (
              <li key={m.id} className="group relative overflow-hidden rounded-lg border border-border">
                <MediaThumb asset={m} className="aspect-square" />
                {i === 0 && <span className="absolute top-1.5 left-1.5 rounded bg-zinc-900/75 px-1.5 py-0.5 text-[10px] font-medium text-white">Cover</span>}
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Remove ${m.fileName}`}
                    onClick={() => onChange(selected.filter((s) => s.id !== m.id).map((s) => s.id))}
                    className="absolute top-1.5 right-1.5 rounded-full bg-zinc-900/75 p-1 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Add media"
          description="Select from your library or upload new files."
          className="max-w-3xl"
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => { onChange(picked); setOpen(false); }}>
                <Check /> Use {picked.length} selected
              </Button>
            </>
          }
        >
          <MediaUploader compact onUploaded={(m) => { onUploaded(m); setPicked((p) => [...p, m.id]); }} />
          {library.length > 0 && (
            <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
              {library.map((m) => {
                const idx = picked.indexOf(m.id);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => setPicked((p) => (idx >= 0 ? p.filter((x) => x !== m.id) : [...p, m.id]))}
                      className={cn("relative block w-full overflow-hidden rounded-lg border-2 text-left", idx >= 0 ? "border-primary" : "border-transparent")}
                      aria-pressed={idx >= 0}
                      title={`${m.fileName} · ${mediaMeta(m)}`}
                    >
                      <MediaThumb asset={m} className="aspect-square" />
                      {idx >= 0 && <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-white">{idx + 1}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function PublishPanel({
  item,
  options,
  route,
  account,
  errors,
  dirty,
  campaignId,
  setCampaignId,
  persist,
  text,
}: {
  item: StudioItem | null;
  options: StudioOptions;
  route: ReturnType<typeof routeFor>;
  account: StudioAccount | undefined;
  errors: number;
  dirty: boolean;
  campaignId: string;
  setCampaignId: (v: string) => void;
  persist: () => Promise<string | null>;
  text: string;
}) {
  const router = useRouter();
  const tz = account?.timezone ?? options.timezone;
  const refresh = () => router.refresh();
  const [when, setWhen] = React.useState(item?.scheduledAt ? utcToZonedWallTime(new Date(item.scheduledAt), tz) : "");
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [publishedOpen, setPublishedOpen] = React.useState(false);
  const submit = useAction(submitForReview, { onSuccess: refresh });
  const approve = useAction(approveContent, { onSuccess: refresh });
  const reject = useAction(rejectContent, { onSuccess: () => { setRejectOpen(false); refresh(); } });
  const schedule = useAction(scheduleContent, { onSuccess: refresh });
  const now = useAction(publishNow, { onSuccess: refresh });
  const unschedule = useAction(unscheduleContent, { onSuccess: refresh });
  const retry = useAction(retryPublish, { onSuccess: refresh });
  const mark = useAction(markPublished, { onSuccess: () => { setPublishedOpen(false); refresh(); } });
  const status = item?.status ?? "draft";
  const needsApproval = options.requireApproval && !["approved", "scheduled"].includes(status) && !(status === "failed");
  const blockedReason =
    !options.emailVerified ? "Verify your email to schedule posts." : !account ? "Choose an account in the brief." : route.mode === "blocked" ? route.text : errors ? "Fix the checks above first." : null;

  const withSave = async (fn: (id: string) => Promise<unknown>) => {
    const id = await persist();
    if (id) await fn(id);
  };

  return (
    <Card>
      <CardHeader title="Publish" description={item?.scheduledAt && status === "scheduled" ? `Scheduled for ${formatInZone(item.scheduledAt, tz)}` : `Times shown in ${timeZoneLabel(tz)}`} />
      <CardBody className="space-y-4">
        <div className={cn("flex gap-2.5 rounded-lg px-3 py-2.5 text-xs", route.mode === "direct" ? "bg-success-soft text-success" : route.mode === "blocked" ? "bg-danger-soft text-danger" : route.mode === "none" ? "bg-subtle text-muted" : "bg-info-soft text-info")}>
          <Send className="mt-0.5 size-3.5 shrink-0" />
          <span>{route.text}</span>
        </div>

        {options.campaigns.length > 0 && status !== "published" && (
          <Field label="Campaign" htmlFor="campaign" optional>
            <Select id="campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} disabled={!options.can.create}>
              <option value="">None</option>
              {options.campaigns.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        {status === "published" ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm text-success">
              <CheckCircle2 className="size-4" /> {item?.simulated ? "Simulated publish" : "Published"} {item?.publishedAt && formatInZone(item.publishedAt, tz)}
            </p>
            {item?.simulated && <p className="text-xs text-muted">Demo account — nothing was sent to a platform.</p>}
            {item?.publishMode === "reminder" && <p className="text-xs text-muted">Marked as published manually (reminder workflow).</p>}
            {item?.publishedUrl && (
              <a href={item.publishedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                View on platform <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
        ) : status === "review" ? (
          options.can.approve ? (
            <div className="space-y-2">
              <p className="text-sm text-fg-2">This post is waiting for approval.</p>
              <div className="flex gap-2">
                <Button className="flex-1" loading={approve.pending} onClick={() => approve.run({ id: item!.id, note: "" })}>
                  <Check /> Approve
                </Button>
                <Button variant="secondary" className="flex-1" onClick={() => setRejectOpen(true)}>
                  Request changes
                </Button>
              </div>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Clock className="size-4" /> Waiting for an approver.
            </p>
          )
        ) : (
          <>
            {status === "scheduled" && item?.publishMode === "reminder" && item.reminder.reminderSentAt && (
              <div className="space-y-2 rounded-lg border border-info/20 bg-info-soft p-3">
                <p className="text-sm font-medium text-info">Ready to post manually</p>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard.writeText(text); toast.success("Copied caption and hashtags."); }}>
                    <Copy /> Copy text
                  </Button>
                  <Button size="sm" onClick={() => setPublishedOpen(true)}>
                    <Check /> Mark as published
                  </Button>
                </div>
              </div>
            )}

            {needsApproval && options.can.create ? (
              <div className="space-y-2">
                <p className="text-xs text-muted">This workspace requires approval before scheduling.</p>
                <Button className="w-full" loading={submit.pending || false} disabled={!!blockedReason && blockedReason !== "Choose an account in the brief."} onClick={() => withSave((id) => submit.run({ id }))}>
                  <Send /> Submit for approval
                </Button>
              </div>
            ) : options.can.publish ? (
              <div className="space-y-3">
                <Field label={status === "scheduled" ? "Reschedule" : "Schedule for"} htmlFor="when" hint={timeZoneLabel(tz)}>
                  <Input id="when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
                </Field>
                {options.bestTimes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted">Suggested:</span>
                    {options.bestTimes.map((b) => (
                      <Tooltip key={b.label} content={`From your posting history (${b.confidence} confidence). Opens the best-time page for details.`}>
                        <button type="button" onClick={() => setWhen(nextOccurrence(b.day, b.startHour, tz))} className="rounded-md border border-border bg-surface px-2 py-0.5 text-xs text-fg-2 hover:border-primary hover:text-primary">
                          {b.label}
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                )}
                {blockedReason && <p className="text-xs text-warning">{blockedReason}</p>}
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    disabled={!when || !!blockedReason}
                    loading={schedule.pending}
                    onClick={() => withSave((id) => schedule.run({ id, scheduledAt: zonedWallTimeToUtc(when, tz) }))}
                  >
                    <CalendarClock /> {status === "scheduled" ? "Reschedule" : "Schedule"}
                  </Button>
                  {status === "failed" ? (
                    <Button variant="secondary" loading={retry.pending} disabled={!!blockedReason} onClick={() => withSave((id) => retry.run({ id }))}>
                      <RefreshCw /> Retry
                    </Button>
                  ) : (
                    <ConfirmDialog
                      trigger={
                        <Button variant="secondary" disabled={!!blockedReason || now.pending} loading={now.pending}>
                          Publish now
                        </Button>
                      }
                      title="Publish now?"
                      description={route.mode === "reminder" ? "You'll get the content ready to post manually right away." : route.mode === "simulated" ? "This is a demo account, so publishing is simulated." : `This sends the post to ${account ? getPlatform(account.platform).name : "the platform"} immediately.`}
                      destructive={false}
                      confirmLabel="Publish now"
                      onConfirm={() => withSave((id) => now.run({ id }))}
                    />
                  )}
                </div>
                {status === "scheduled" && (
                  <Button variant="ghost" size="sm" loading={unschedule.pending} onClick={() => unschedule.run({ id: item!.id })}>
                    <Ban /> Remove from schedule
                  </Button>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted">Your role can't schedule posts. Save your draft and ask an editor.</p>
            )}
            {dirty && item && <p className="text-xs text-muted">Your changes will be saved first.</p>}
          </>
        )}
      </CardBody>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent title="Request changes" description="Your note is sent to the author.">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reject.run({ id: item!.id, reason: String(new FormData(e.currentTarget).get("reason")) });
            }}
            className="space-y-4"
          >
            <Field label="What should change?" htmlFor="reason" error={reject.fieldErrors.reason}>
              <Textarea id="reason" name="reason" required autoFocus />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={reject.pending}>
                Send back
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={publishedOpen} onOpenChange={setPublishedOpen}>
        <DialogContent title="Mark as published" description="Confirm you've posted this on the platform. Add the post link so analytics and reports can reference it.">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              mark.run({ id: item!.id, url: String(new FormData(e.currentTarget).get("url") ?? "") });
            }}
            className="space-y-4"
          >
            <Field label="Post URL" htmlFor="url" optional error={mark.fieldErrors.url}>
              <Input id="url" name="url" type="url" placeholder="https://" />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={mark.pending}>
                Confirm published
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function ItemMenu({ item }: { item: StudioItem }) {
  const router = useRouter();
  const dup = useAction(duplicateContent, { onSuccess: (r) => router.push(`/app/studio/${(r.data as { id: string }).id}`) });
  const cancel = useAction(cancelContent, { onSuccess: () => router.refresh() });
  const del = useAction(deleteContent, { onSuccess: () => router.push("/app/calendar?view=list") });
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="secondary" size="icon" aria-label="More actions">
          <MoreHorizontal />
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuItem onSelect={() => dup.run({ id: item.id })}>
          <CopyPlus /> Duplicate
        </MenuItem>
        {!["published", "publishing", "cancelled"].includes(item.status) && (
          <MenuItem onSelect={() => cancel.run({ id: item.id })}>
            <Ban /> Cancel post
          </MenuItem>
        )}
        <MenuSeparator />
        <ConfirmDialog
          trigger={
            <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-danger hover:bg-danger-soft">
              <Trash2 className="size-4" /> Delete
            </button>
          }
          title="Delete this post?"
          description={item.status === "published" ? "This removes it from RF Media only. It stays live on the platform." : "This deletes the post, its versions and history. This can't be undone."}
          confirmLabel="Delete"
          onConfirm={() => del.run({ id: item.id })}
        />
      </MenuContent>
    </Menu>
  );
}

const ACTION_LABEL: Record<string, string> = {
  created: "created the post",
  edited: "edited",
  submitted: "submitted for approval",
  approved: "approved",
  rejected: "requested changes",
  scheduled: "scheduled",
  rescheduled: "rescheduled",
  cancelled: "cancelled",
  published: "published",
  failed: "publishing failed",
  comment: "commented",
};

function HistoryCard({ item, readOnly }: { item: StudioItem; readOnly: boolean }) {
  const router = useRouter();
  const restore = useAction(restoreVersion, { onSuccess: () => router.refresh() });
  const comment = useAction(addComment, { onSuccess: () => router.refresh() });
  const [note, setNote] = React.useState("");
  return (
    <Card>
      <Tabs defaultValue="activity">
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 className="text-[15px] font-semibold">History</h2>
          <TabsList>
            <TabsTrigger value="activity">Activity</TabsTrigger>
            <TabsTrigger value="versions">
              <History /> Versions
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="activity" className="px-5 pt-3 pb-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!note.trim()) return;
              const r = await comment.run({ id: item.id, note });
              if (r?.ok) setNote("");
            }}
            className="mb-3 flex gap-2"
          >
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a comment for your team" aria-label="Comment" />
            <Button type="submit" variant="secondary" loading={comment.pending}>
              Post
            </Button>
          </form>
          <ol className="max-h-72 space-y-3 overflow-y-auto scrollbar-thin">
            {item.activities.map((a) => (
              <li key={a.id} className="text-[13px]">
                <p className="text-fg-2">
                  <span className="font-medium text-fg">{a.by}</span> {ACTION_LABEL[a.action] ?? a.action}
                  <span className="text-faint"> · {relativeTime(a.createdAt)}</span>
                </p>
                {a.note && a.action !== "scheduled" && a.action !== "rescheduled" && <p className="mt-0.5 rounded-md bg-subtle px-2 py-1 text-xs text-fg-2">{a.note}</p>}
              </li>
            ))}
          </ol>
        </TabsContent>
        <TabsContent value="versions" className="px-5 pt-3 pb-5">
          {item.versions.length === 0 ? (
            <p className="text-sm text-muted">No saved versions yet.</p>
          ) : (
            <ul className="space-y-2">
              {item.versions.map((v, i) => (
                <li key={v.versionNumber} className="flex items-center justify-between gap-2 text-[13px]">
                  <span>
                    <span className="font-medium">v{v.versionNumber}</span>
                    <span className="text-muted">
                      {" "}
                      · {v.by} · {relativeTime(v.createdAt)}
                    </span>
                  </span>
                  {i === 0 ? (
                    <Badge>Current</Badge>
                  ) : (
                    !readOnly && (
                      <Button size="sm" variant="ghost" loading={restore.pending} onClick={() => restore.run({ id: item.id, versionNumber: v.versionNumber })}>
                        Restore
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
      <p className="border-t border-border px-5 py-2.5 text-[11px] text-muted">
        Status: {item.simulated ? "Simulated publish on a demo account." : item.status === "published" && item.publishMode === "reminder" ? "Marked as published by your team." : statusMeta(item.status).description}
      </p>
    </Card>
  );
}
