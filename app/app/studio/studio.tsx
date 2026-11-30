"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, ArrowLeft, CalendarClock, Check, CheckCircle2, ChevronDown, Copy, ExternalLink, History, ImagePlus, MoreHorizontal,
  RefreshCw, Repeat2, Send, Sparkles, Trash2, Undo2, WandSparkles, X, XCircle, CopyPlus, Ban, ShieldAlert, Info, Clock, Loader2, CalendarRange, Palette, Clapperboard } from "lucide-react";
import { toast } from "sonner";
import { Button, ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Label, Select, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, ConfirmDialog } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Segmented, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InfoTip, Tooltip } from "@/components/ui/tooltip";
import { PageHeader, Progress } from "@/components/ui/misc";
import { TagInput } from "@/components/tag-input";
import { MediaThumb, MediaUploader, mediaMeta, type MediaItem } from "@/components/media";
import { PostPreview } from "@/components/post-preview";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { FORMAT_LABELS, getPlatform, mediaPublishesDirectly, platformList, type Format } from "@/lib/platforms";
import { GOALS, LANGUAGES, TONES, statusMeta } from "@/lib/content";
import { applyHashtagPref, type PlanPostBrief } from "@/lib/content-plan";
import { composeCaption, validateForPlatform } from "@/lib/ai/review";
import { addDesignToMedia, designNotAdded } from "@/lib/design/slides";
import { scoreContent, type AccountPerformance } from "@/lib/ai/score";
import { ContentScoreCard } from "@/components/content-score";
import { RecurrenceCard, type RecurrenceInfo } from "@/components/recurrence-card";
import { formatInZone, formatWithZone, nextWeekdayAt, timeZoneLabel, zoneCity } from "@/lib/time";
import { cn, relativeTime } from "@/lib/utils";
import {
  approveContent, cancelContent, deleteContent, duplicateContent, generateDraft, markPublished, publishNow, rejectContent,
  restoreVersion, retryPublish, saveContent, finishAutomatically, scheduleContent, submitForReview, unscheduleContent, addComment,
} from "../content/actions";
import { fieldValue, pickMoment, pickTyped, skippedTimeNotice, zoneChangeNotice } from "./schedule-time";

export type StudioAccount = {
  id: string;
  platform: string;
  name: string;
  username: string;
  isDemo: boolean;
  status: string;
  /** The zone a post on this account uses: the account's own, or the workspace's when it follows it. */
  timezone: string;
  publishingVerified: boolean;
};
/** A best posting window: weekday (0 = Sunday) and the window's first hour, in the zone it was worked out in. */
export type BestTimeChip = { day: number; startHour: number; label: string; confidence: string };
export type StudioOptions = {
  accounts: StudioAccount[];
  pillars: { id: string; name: string; color: string }[];
  campaigns: { id: string; name: string }[];
  brand: { tone: string; languages: string[]; ctaPreferences: string[]; profileComplete: boolean };
  media: MediaItem[];
  uploadsEnabled: boolean;
  timezone: string;
  requireApproval: boolean;
  can: { create: boolean; approve: boolean; publish: boolean };
  emailVerified: boolean;
  ai: { provider: "anthropic" | "xai" | "groq" | "offline-template"; used: number; limit: number };
  /** Pooled best windows (each post read in its own account's zone), for a post with no account yet. */
  bestTimes: BestTimeChip[];
  /** Each account's own best windows, keyed by account id, worked out in that account's zone. */
  accountBestTimes: Record<string, BestTimeChip[]>;
  /** Last-90-day results per account, keyed by account id; used by the content score. */
  performance: Record<string, AccountPerformance>;
};
export type StudioItem = {
  id: string;
  status: string;
  /** A plan draft that fully automatic mode can finish and schedule. */
  autoFinish?: boolean;
  socialAccountId: string | null;
  campaignId: string | null;
  contentPillarId: string | null;
  title: string;
  /** For a content-plan post: the plan's brief for it, so writing it again uses the plan's topic, tone and language. */
  plan?: PlanPostBrief | null;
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
  recurrence: RecurrenceInfo;
  versions: { versionNumber: number; createdAt: string; by: string }[];
  activities: { id: string; action: string; note: string; by: string; createdAt: string }[];
};
export type StudioPrefill = { topic?: string; pillarId?: string; format?: string; goal?: string; accountId?: string; date?: string; title?: string };
/** A design made for this post in the Photo or Video maker ("Add to my post"), to put on it. */
export type StudioAdded = { ids: string[]; made: "photo" | "video"; format: string; replace: boolean; alt: string };

type Field = "hook" | "caption" | "script" | "cta" | "hashtags" | "altText";
const VIDEO_FORMATS = ["reel", "video", "story"];

/** The platform's format that fits a design: a Reel or video for a video, a post for slides. */
function formatForDesign(made: "photo" | "video", format: string, formats: readonly string[]): string | null {
  const order = made === "video" ? [format, "reel", "video"] : [format, "post"];
  return order.find((f) => formats.includes(f)) ?? null;
}

function routeFor(account: StudioAccount | undefined, format: string, media: { mimeType: string }[]) {
  if (!account) return { mode: "none" as const, text: "Choose an account to schedule this post." };
  const meta = getPlatform(account.platform);
  if (account.status !== "connected") return { mode: "blocked" as const, text: "This account needs to be reconnected before publishing." };
  if (account.isDemo) return { mode: "simulated" as const, text: "Demo account: publishing is simulated. Nothing is sent to a platform." };
  if (!account.publishingVerified || !meta.apiPublishFormats.includes(format as Format) || !mediaPublishesDirectly(account.platform, media))
    return { mode: "reminder" as const, text: `At the scheduled time you'll get a reminder with everything ready to post on ${meta.name}, then mark it as published.` };
  return { mode: "direct" as const, text: `Published automatically to ${meta.name} via the official API. We only mark it published once ${meta.name} confirms.` };
}

export function Studio({ options, item, prefill = {}, added }: { options: StudioOptions; item: StudioItem | null; prefill?: StudioPrefill; added?: StudioAdded }) {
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

  // A design made for this post in the Photo or Video maker: put it on the post as an unsaved change.
  const addedOnce = React.useRef(false);
  React.useEffect(() => {
    if (!added || !item || addedOnce.current || readOnly) return;
    addedOnce.current = true;
    // Drop the details from the address, so reloading doesn't add it again.
    router.replace(`/app/studio/${item.id}`, { scroll: false });
    // Files are never cut to make room: when the design doesn't fit, the post stays as it was.
    const media = addDesignToMedia(c.mediaAssetIds, added.ids, added.replace);
    if (!media.ok) {
      toast.warning(designNotAdded(media.has, media.adds, added.made), { duration: 15_000 });
      return;
    }
    const format = formatForDesign(added.made, added.format, platform.formats);
    setC((s) => ({
      ...s,
      mediaAssetIds: media.ids,
      format: format ?? s.format,
      altText: added.alt && (added.replace || !s.altText.trim()) ? added.alt : s.altText,
    }));
    setDirty(true);
    toast.success(added.made === "video" ? "Your video is on the post. Save to keep it." : "Your design is on the post. Save to keep it.");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    // A plan post starts from its plan's brief (topic, tone, language, length), whether or not it's drafted yet.
    topic: prefill.topic ?? (item?.plan?.topic || (item && !item.caption ? item.title : "")),
    tone: item?.plan?.tone ?? options.brand.tone,
    language: item?.plan?.language ?? options.brand.languages[0] ?? "English",
    length: item?.plan?.length ?? ("medium" as "short" | "medium" | "long"),
    cta: item?.plan ? item.plan.cta : (options.brand.ctaPreferences[0] ?? ""),
    include: "",
    exclude: "",
  });
  const [advanced, setAdvanced] = React.useState(false);
  // Less-used post fields stay folded away unless they already have something in them.
  const [moreFields, setMoreFields] = React.useState(() => !!(item?.script || (item?.altText && !item.mediaAssetIds.length)));
  // Existing posts with text and an account open on the post itself; the brief stays one click away.
  const [briefOpen, setBriefOpen] = React.useState(!item || !(item.hook || item.caption) || !firstAccount);
  const [rationale, setRationale] = React.useState<{ rationale: string; platformNotes: string } | null>(null);
  const [aiUsage, setAiUsage] = React.useState({ used: options.ai.used, limit: options.ai.limit });
  const [undo, setUndo] = React.useState<typeof c | null>(null);
  const [regenField, setRegenField] = React.useState<Field | null>(null);

  const gen = useAction(generateDraft);
  const drafting = gen.pending && !regenField;
  const save = useAction(saveContent);
  const mediaById = new Map(options.media.map((m) => [m.id, m]));
  const [extraMedia, setExtraMedia] = React.useState<MediaItem[]>([]);
  extraMedia.forEach((m) => mediaById.set(m.id, m));
  const selectedMedia = c.mediaAssetIds.map((id) => mediaById.get(id)).filter(Boolean) as MediaItem[];

  const route = routeFor(account, c.format, selectedMedia);
  const validations = validateForPlatform({
    platform: platform.id,
    format: c.format,
    hook: c.hook,
    caption: c.caption,
    cta: c.cta,
    hashtags: c.hashtags,
    mediaCount: selectedMedia.length,
    media: selectedMedia,
    direct: route.mode === "direct",
  });
  const errors = validations.filter((v) => v.level === "error");
  const fullText = composeCaption(c);
  // The account's own above-average hashtags that aren't on this post yet.
  const suggestedTags = (account ? (options.performance[account.id]?.topHashtags ?? []) : []).filter((t) => !c.hashtags.some((h) => h.toLowerCase() === t.tag)).slice(0, 5);
  // The post's zone follows its account (the workspace's with no account yet), and so do its best windows:
  // the time field, the suggested times and the score's timing all read the post in that zone.
  const timeZone = account?.timezone ?? options.timezone;
  const bestTimes = account ? (options.accountBestTimes[account.id] ?? []) : options.bestTimes;
  const score = scoreContent({
    platform: platform.id,
    format: c.format,
    goal: c.goal,
    hook: c.hook,
    caption: c.caption,
    cta: c.cta,
    hashtags: c.hashtags,
    reviewFlags: c.reviewFlags,
    pillarName: options.pillars.find((p) => p.id === c.pillarId)?.name ?? null,
    scheduledAt: item?.scheduledAt ?? null,
    timeZone,
    bestTimes,
    performance: account ? (options.performance[account.id] ?? null) : null,
    formatLabel: (f) => FORMAT_LABELS[f as Format] ?? f,
  });
  const hasDraft = !!(c.hook || c.caption);

  const generate = async (fields?: Field[]) => {
    if (brief.topic.trim().length < 3) {
      toast.error("Describe the topic first (step 1).");
      setBriefOpen(true);
      requestAnimationFrame(() => document.getElementById("topic")?.focus());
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
      notes: item?.plan?.notes || undefined,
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
      if (want("hashtags")) {
        // A plan post keeps its plan's hashtag choice ("a few", "none"), as its first draft did.
        next.hashtags = item?.plan ? applyHashtagPref(g.hashtags, item.plan.hashtags, platform.id) : g.hashtags.map((h) => h.replace(/^#/, "").replace(/\s+/g, ""));
      }
      if (!s.title && !fields) next.title = brief.topic.slice(0, 80);
      return next;
    });
    setRationale({ rationale: g.rationale, platformNotes: g.platformNotes });
    if (d.usage.limit) setAiUsage({ used: d.usage.used, limit: d.usage.limit });
    setDirty(true);
    toast.success(fields ? "Updated." : "Done. Read it through and change anything you like before posting.");
    // Below xl the content sits under the brief; bring the new draft into view if it's off screen.
    if (!fields) {
      const el = document.getElementById("content-card");
      if (el && !window.matchMedia("(min-width: 1280px)").matches) {
        const top = el.getBoundingClientRect().top;
        if (top < 56 || top > window.innerHeight - 120)
          el.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    }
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
    return data.id;
  };

  // Designs are made on their own page; save the post first so nothing typed here is lost.
  const [opening, setOpening] = React.useState<"photo" | "video" | null>(null);
  const openMaker = async (kind: "photo" | "video") => {
    setOpening(kind);
    const id = await persist();
    if (!id) {
      setOpening(null);
      return;
    }
    router.push(`/app/create/${kind}?post=${id}`);
  };

  return (
    <div>
      {/* Header */}
      <PageHeader
        eyebrow={
          <Link href="/app/calendar?view=list" className="inline-flex items-center gap-1 rounded-sm text-[13px] text-muted hover:text-fg">
            <ArrowLeft className="size-3.5" /> All posts
          </Link>
        }
        title={c.title || (item ? "Untitled post" : "Create a post")}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {item ? <StatusBadge status={item.status} /> : <span className="text-[13px]">New post · not saved yet</span>}
            {c.aiAssisted && (
              <Tooltip content="Created with AI assistance. Review everything before publishing.">
                <span>
                  <Badge tone="primary">
                    <Sparkles className="size-3" /> AI-assisted
                  </Badge>
                </span>
              </Tooltip>
            )}
            {!readOnly && item && <span className="text-xs text-muted">{dirty ? "Unsaved changes" : "All changes saved"}</span>}
          </span>
        }
        actions={
          <>
            {!item && !hasDraft && options.can.create && (
              <Link href="/app/studio/repurpose" className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary hover:bg-primary-soft">
                <Repeat2 className="size-4" /> Turn something into posts
              </Link>
            )}
            {!item && !hasDraft && options.can.create && (
              <Link href="/app/studio/plan" className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary hover:bg-primary-soft">
                <CalendarRange className="size-4" /> Plan many posts
              </Link>
            )}
            {undo && !readOnly && (
              <Button variant="ghost" onClick={() => { setC(undo); setUndo(null); setDirty(true); }}>
                <Undo2 /> Undo generation
              </Button>
            )}
            {!readOnly && (
              <Button variant="secondary" loading={save.pending} onClick={() => persist()} disabled={!dirty && !!item}>
                {item ? "Save changes" : "Save draft"}
              </Button>
            )}
            {item && <ItemMenu item={item} />}
          </>
        }
      />

      {item?.rejectionReason && item.status === "draft" && (
        <Banner tone="warning" icon={AlertTriangle} title="Changes requested">
          {item.rejectionReason}
        </Banner>
      )}
      {item?.status === "failed" && item.lastError && (
        <Banner
          tone="danger"
          icon={XCircle}
          title="Publishing failed"
          role="alert"
          footer={options.can.publish ? "Fix the issue, then use Retry in the Publish panel." : "Ask someone who can publish to retry it once the issue is fixed."}
        >
          {item.lastError}
        </Banner>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* LEFT: brief, content, media */}
        <div className="min-w-0 space-y-6">
          {!readOnly && (
            <Card>
              <CardHeader
                className={briefOpen ? undefined : "pb-4"}
                title={<span className="flex items-center gap-2"><Step n={1} /> What&apos;s it about?</span>}
                description={
                  briefOpen
                    ? "Tell the AI what this post is about and it writes the caption. It also uses your brand profile."
                    : `${account ? `${platform.name} · ${account.name}${account.status !== "connected" ? " (reconnect needed)" : ""}` : platform.name} · ${FORMAT_LABELS[c.format as Format] ?? c.format} · ${GOALS.find((g) => g.value === c.goal)?.label ?? c.goal}`
                }
                action={
                  (!options.brand.profileComplete || !briefOpen || (item && accountId)) && (
                    <>
                      {!options.brand.profileComplete && (
                        <ButtonLink href="/app/brand" variant="link" size="sm">
                          Complete brand profile
                        </ButtonLink>
                      )}
                      {!briefOpen ? (
                        <Button variant="secondary" size="sm" aria-expanded={false} aria-controls="brief-body" onClick={() => setBriefOpen(true)}>
                          <WandSparkles /> Change
                        </Button>
                      ) : (
                        item && accountId && (
                          <Button variant="ghost" size="sm" aria-expanded aria-controls="brief-body" onClick={() => setBriefOpen(false)}>
                            Hide
                          </Button>
                        )
                      )}
                    </>
                  )
                }
              />
              {!briefOpen && options.ai.provider === "offline-template" && (
                <CardBody className="-mt-1 pt-0">
                  <p className="flex items-center gap-1 text-xs text-warning">
                    <Info className="size-3" /> AI isn&apos;t set up here yet, so drafts come from a simple template.
                  </p>
                </CardBody>
              )}
              {briefOpen && (
              <CardBody id="brief-body" className="space-y-4">
                <Field label="What's the post about?" htmlFor="topic" hint="One or two sentences. Add any facts you want in it, like dates or prices. The AI won't make them up.">
                  <Textarea
                    id="topic"
                    className="min-h-20"
                    value={brief.topic}
                    onChange={(e) => setBrief({ ...brief, topic: e.target.value })}
                    placeholder="e.g. Our new weekend brunch menu launches Saturday; highlight the three vegan dishes"
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Account" htmlFor="account">
                    <Select id="account" value={accountId} onChange={(e) => { setAccountId(e.target.value); setDirty(true); }}>
                      <option value="">No account yet: pick a platform</option>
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
                </div>
                <button type="button" onClick={() => setAdvanced((a) => !a)} className="flex items-center gap-1 text-[13px] font-medium text-muted hover:text-fg" aria-expanded={advanced} aria-controls="brief-more">
                  <ChevronDown className={cn("size-4 transition-transform", advanced && "rotate-180")} /> More options: goal, theme, tone, language, length
                </button>
                {advanced && (
                <div id="brief-more" className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Goal" htmlFor="goal">
                    <Select id="goal" value={c.goal} onChange={(e) => set("goal", e.target.value)}>
                      {GOALS.map((g) => (
                        <option key={g.value} value={g.value}>
                          {g.label}: {g.description}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Theme" htmlFor="pillar" tip="Your content themes (pillars). Tagging posts lets Results compare topics.">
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
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Tone" htmlFor="tone">
                    <Select id="tone" value={brief.tone} onChange={(e) => setBrief({ ...brief, tone: e.target.value })}>
                      {[...new Set([...TONES, brief.tone])].map((t) => (
                        <option key={t} value={t}>
                          {t[0]!.toUpperCase() + t.slice(1)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Language" htmlFor="lang">
                    <Select id="lang" value={brief.language} onChange={(e) => setBrief({ ...brief, language: e.target.value })}>
                      {[...new Set([...options.brand.languages, ...LANGUAGES, brief.language])].map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Length">
                    <Segmented
                      label="Length"
                      value={brief.length}
                      onChange={(length) => setBrief({ ...brief, length })}
                      options={[{ value: "short", label: "Short" }, { value: "medium", label: "Medium" }, { value: "long", label: "Long" }]}
                      className="w-full [&>button]:flex-1 [&>button]:justify-center"
                    />
                  </Field>
                </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Call to action" htmlFor="bcta" hint="What people should do next. The AI works it in.">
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
                </div>
                )}
                <div className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 text-xs text-muted">
                    <div className="flex items-center gap-2">
                      <span>
                        AI writing this month: <span className="font-medium text-fg tabular">{aiUsage.used}</span> of {aiUsage.limit}
                      </span>
                    </div>
                    <Progress value={(aiUsage.used / Math.max(1, aiUsage.limit)) * 100} className="mt-1.5 w-40" tone={aiUsage.used / aiUsage.limit > 0.9 ? "warning" : "primary"} />
                    {options.ai.provider === "offline-template" && (
                      <p className="mt-1.5 flex items-center gap-1 text-warning">
                        <Info className="size-3" /> AI isn&apos;t set up here yet, so drafts come from a simple template.
                      </p>
                    )}
                  </div>
                  {/* Regenerating replaces reviewed text, so it isn't a second primary next to Approve/Schedule. */}
                  <Button variant={c.caption || c.hook ? "secondary" : "primary"} onClick={() => generate()} loading={gen.pending && !regenField} disabled={gen.pending}>
                    <WandSparkles /> {c.caption || c.hook ? "Write it again" : "Write it with AI"}
                  </Button>
                </div>
              </CardBody>
              )}
            </Card>
          )}

          <Card id="content-card" className="scroll-mt-20" aria-busy={drafting || undefined}>
            <CardHeader
              title={<span className="flex items-center gap-2">{!readOnly && <Step n={2} />} Caption</span>}
              description={
                item && ["published", "publishing"].includes(item.status)
                  ? "Published posts can't be edited. Duplicate it to make a new version."
                  : !options.can.create
                    ? "View only. Your role can't edit posts."
                    : hasDraft
                      ? "Change anything you like. Rewrite one part and the rest stays."
                      : "Write it yourself, or let the AI write it in step 1. You can change everything."
              }
            />
            <CardBody className="space-y-4">
              <div role="status" aria-live="polite" className="empty:mb-0">
                {drafting && (
                  <p className="flex items-center gap-2 rounded-2xl border border-border bg-subtle px-3 py-2 text-[13px] text-fg-2">
                    <Loader2 className="size-4 animate-spin text-primary" /> Writing your post…
                  </p>
                )}
              </div>
              <fieldset disabled={readOnly} className={cn("space-y-4 transition-opacity", drafting && "opacity-60")}>
                <RegenField label="First line" field="hook" onRegen={generate} busy={regenField === "hook"} readOnly={readOnly} hasDraft={hasDraft} isEmpty={!c.hook.trim()} tip="The first line people see (the hook). It decides whether they keep reading.">
                  <Input id="hook" value={c.hook} onChange={(e) => set("hook", e.target.value)} />
                </RegenField>
                <RegenField
                  label="Caption"
                  field="caption"
                  onRegen={generate}
                  busy={regenField === "caption"}
                  readOnly={readOnly}
                  hasDraft={hasDraft}
                  isEmpty={!c.caption.trim()}
                  counter={
                    <span className="flex items-center gap-1">
                      <span className={cn("tabular", fullText.length > platform.captionLimit ? "text-danger" : "text-muted")}>
                        Full post: {fullText.length.toLocaleString("en-IN")} / {platform.captionLimit.toLocaleString("en-IN")}
                      </span>
                      <InfoTip>{`Hook, caption, call to action and hashtags together: what gets posted, counted against ${platform.name}'s limit.`}</InfoTip>
                    </span>
                  }
                >
                  <Textarea id="caption" className="min-h-40" value={c.caption} onChange={(e) => set("caption", e.target.value)} />
                </RegenField>
                <RegenField label="Call to action" field="cta" onRegen={generate} busy={regenField === "cta"} readOnly={readOnly} hasDraft={hasDraft} isEmpty={!c.cta.trim()} tip="What people should do next, e.g. Book a table or Visit the link in bio.">
                  <Input id="cta" value={c.cta} onChange={(e) => set("cta", e.target.value)} />
                </RegenField>
                <RegenField
                  label="Hashtags"
                  field="hashtags"
                  onRegen={generate}
                  busy={regenField === "hashtags"}
                  readOnly={readOnly}
                  hasDraft={hasDraft}
                  isEmpty={c.hashtags.length === 0}
                  counter={
                    <span className="text-muted tabular">
                      {c.hashtags.length} added · {platform.recommendedHashtags[0]}–{platform.recommendedHashtags[1]} recommended for {platform.name}
                    </span>
                  }
                >
                  <TagInput id="hashtags" value={c.hashtags} onChange={(v) => set("hashtags", v.map((h) => h.replace(/^#/, "").replace(/\s+/g, "")))} prefix="#" max={platform.hashtagLimit} placeholder="Type a hashtag, press Enter" />
                  {!readOnly && suggestedTags.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-muted">Worked well for you:</span>
                      {suggestedTags.map((t) => (
                        <button
                          key={t.tag}
                          type="button"
                          onClick={() => set("hashtags", [...c.hashtags, t.tag])}
                          title={`Posts with #${t.tag} averaged ${t.er.toFixed(1)}% engagement (${t.uses} posts). Click to add.`}
                          className="rounded-full border border-border bg-surface px-2 py-0.5 font-medium text-fg-2 transition-colors hover:border-primary/40 hover:text-primary"
                        >
                          + #{t.tag} <span className="font-normal text-muted">{t.er.toFixed(1)}%</span>
                        </button>
                      ))}
                    </div>
                  )}
                </RegenField>
                <button type="button" onClick={() => setMoreFields((m) => !m)} className="flex items-center gap-1 text-[13px] font-medium text-muted hover:text-fg" aria-expanded={moreFields} aria-controls="content-more">
                  <ChevronDown className={cn("size-4 transition-transform", moreFields && "rotate-180")} /> More: name for your team, image description{VIDEO_FORMATS.includes(c.format) ? ", video script" : ""}
                </button>
                {moreFields && (
                  <div id="content-more" className="space-y-4">
                    <Field label="Name for your team" htmlFor="title" hint="Only your team sees this. It helps you find the post later.">
                      <Input id="title" value={c.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Brunch launch teaser" />
                    </Field>
                    <RegenField label="Image description" field="altText" onRegen={generate} busy={regenField === "altText"} readOnly={readOnly} hasDraft={hasDraft} isEmpty={!c.altText.trim()} tip="Alt text: describes your image for people who use screen readers.">
                      <Textarea id="altText" className="min-h-16" value={c.altText} onChange={(e) => set("altText", e.target.value)} />
                    </RegenField>
                    {VIDEO_FORMATS.includes(c.format) && (
                      <RegenField label="Video script" field="script" onRegen={generate} busy={regenField === "script"} readOnly={readOnly} hasDraft={hasDraft} isEmpty={!c.script.trim()} tip="What to say or show if you film the video yourself.">
                        <Textarea id="script" className="min-h-28 font-mono text-[13px]" value={c.script} onChange={(e) => set("script", e.target.value)} />
                      </RegenField>
                    )}
                  </div>
                )}
              </fieldset>

              {c.reviewFlags.length > 0 && (
                <div id="review-flags" className="scroll-mt-20 rounded-2xl border border-border bg-surface p-3.5">
                  <p className="flex items-center gap-2 text-sm font-medium text-fg">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-warning-soft text-warning">
                      <ShieldAlert className="size-3.5" />
                    </span>
                    Review before publishing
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
                <div className="rounded-2xl border border-border bg-subtle p-3.5 text-[13px] text-fg-2">
                  <p className="font-medium text-fg">Why this angle</p>
                  <p className="mt-1">{rationale.rationale}</p>
                  {rationale.platformNotes && <p className="mt-2 text-muted">Tip: {rationale.platformNotes}</p>}
                </div>
              )}
            </CardBody>
          </Card>

          <MediaCard
            onMake={openMaker}
            opening={opening}
            readOnly={readOnly}
            selected={selectedMedia}
            library={[...extraMedia, ...options.media.filter((m) => !extraMedia.some((e) => e.id === m.id))]}
            onChange={(ids) => set("mediaAssetIds", ids)}
            onUploaded={(m) => setExtraMedia((s) => [m, ...s])}
            uploadsEnabled={options.uploadsEnabled}
          />
        </div>

        {/* RIGHT: preview, checks, publish */}
        <div className="space-y-6 xl:sticky xl:top-20 xl:self-start">
          <Card>
            <CardHeader
              title="Preview"
              description="Close to how it will look. Each app shows posts a little differently."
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

          {hasDraft && <ContentScoreCard score={score} />}

          <Card>
            <CardHeader title="Before you post" description={`${platform.name} · ${FORMAT_LABELS[c.format as Format] ?? c.format}`} />
            <CardBody className="space-y-3">
              {validations.length === 0 && c.reviewFlags.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-success">
                  <CheckCircle2 className="size-4" /> Ready for {platform.name}
                </p>
              ) : (
                <ul className="space-y-2">
                  {validations.length === 0 && (
                    <li className="flex gap-2 text-[13px]">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                      <span className="text-fg-2">Meets {platform.name} format rules</span>
                    </li>
                  )}
                  {validations.map((v) => (
                    <li key={v.message} className="flex gap-2 text-[13px]">
                      {v.level === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-danger" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
                      <span className="text-fg-2">{v.message}</span>
                    </li>
                  ))}
                </ul>
              )}
              {/* AI review flags sit next to the decision too, not only at the bottom of the Content card. */}
              {c.reviewFlags.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted">Needs a human review</p>
                  <ul className="mt-1.5 space-y-2">
                    {c.reviewFlags.map((f) => (
                      <li key={f} className="flex gap-2 text-[13px]">
                        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                        <span className="text-fg-2">{f}</span>
                      </li>
                    ))}
                  </ul>
                  <a href="#review-flags" className="mt-2 inline-block rounded-sm text-xs font-medium text-primary hover:underline">
                    See in content
                  </a>
                </div>
              )}
            </CardBody>
          </Card>

          <PublishPanel
            item={item}
            options={options}
            route={route}
            account={account}
            timeZone={timeZone}
            bestTimes={bestTimes}
            errors={errors.length}
            dirty={dirty}
            campaignId={c.campaignId}
            setCampaignId={(v) => set("campaignId", v)}
            persist={persist}
            text={fullText}
          />

          {item && !["published", "publishing"].includes(item.status) && <RecurrenceCard itemId={item.id} info={item.recurrence} readOnly={readOnly} />}

          {item && <HistoryCard item={item} readOnly={readOnly} />}
        </div>
      </div>
    </div>
  );
}

function Step({ n }: { n: number }) {
  return <span className="flex size-5 items-center justify-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">{n}</span>;
}

function Banner({
  tone,
  icon: Icon,
  title,
  role,
  footer,
  children,
}: {
  tone: "warning" | "danger";
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  role?: "alert" | "status";
  /** Muted next step under the message. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div role={role} className="mb-5 flex items-start gap-3 rounded-[24px] bg-surface clay px-4 py-3 text-[13px] shadow-[var(--shadow-card)]">
      <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", tone === "warning" ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger")}>
        <Icon className="size-3.5" />
      </span>
      <div className="min-w-0 break-words">
        <p className="font-medium text-fg">{title}</p>
        <p className="mt-0.5 leading-relaxed text-fg-2">{children}</p>
        {footer && <p className="mt-1 text-xs text-muted">{footer}</p>}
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
  hasDraft,
  isEmpty,
  counter,
  tip,
  children,
}: {
  label: string;
  field: Field;
  onRegen: (fields: Field[]) => void;
  busy: boolean;
  readOnly: boolean;
  /** Per-field actions only appear once the post has text; before that "Write it with AI" is the one AI action. */
  hasDraft: boolean;
  isEmpty: boolean;
  counter?: React.ReactNode;
  tip?: string;
  children: React.ReactNode;
}) {
  const verb = busy ? (isEmpty ? "Writing" : "Rewriting") : isEmpty ? "Write" : "Rewrite";
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <Label htmlFor={field}>{label}</Label>
          {tip && <InfoTip>{tip}</InfoTip>}
        </span>
        {!readOnly && hasDraft && (
          <button
            type="button"
            onClick={() => onRegen([field])}
            disabled={busy}
            aria-label={`${verb} ${label.toLowerCase()}`}
            className="-my-1 inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted hover:bg-hover hover:text-primary disabled:opacity-60"
          >
            <RefreshCw className={cn("size-3.5", busy && "animate-spin")} aria-hidden /> {busy ? `${verb}…` : verb}
          </button>
        )}
      </div>
      {children}
      {counter && <div className="flex justify-end text-right text-xs">{counter}</div>}
    </div>
  );
}

function MediaCard({
  selected,
  library,
  readOnly,
  onChange,
  onUploaded,
  uploadsEnabled,
  onMake,
  opening,
}: {
  /** Opens the Photo or Video maker for this post. */
  onMake: (kind: "photo" | "video") => void;
  opening: "photo" | "video" | null;
  uploadsEnabled: boolean;
  selected: MediaItem[];
  library: MediaItem[];
  readOnly: boolean;
  onChange: (ids: string[]) => void;
  onUploaded: (m: MediaItem) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<string[]>([]);
  const openPicker = () => {
    setPicked(selected.map((s) => s.id));
    setOpen(true);
  };
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2">{!readOnly && <Step n={3} />} Photo or video</span>}
        description={selected.length ? "The first one is the cover." : "Add your own, or make one here for free."}
        action={
          !readOnly &&
          selected.length > 0 && (
            <>
              <Button size="sm" variant="secondary" onClick={openPicker}>
                <ImagePlus /> Add your own
              </Button>
              <Menu>
                <MenuTrigger asChild>
                  <Button size="sm" variant="secondary" loading={!!opening}>
                    <Palette /> Make one <ChevronDown />
                  </Button>
                </MenuTrigger>
                <MenuContent>
                  <MenuItem onSelect={() => onMake("photo")}>
                    <Palette /> Design a photo
                  </MenuItem>
                  <MenuItem onSelect={() => onMake("video")}>
                    <Clapperboard /> Make a video
                  </MenuItem>
                </MenuContent>
              </Menu>
            </>
          )
        }
      />
      <CardBody>
        {selected.length === 0 ? (
          readOnly ? (
            <p className="rounded-2xl border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted">No media attached.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-3">
              {[
                { key: "own", icon: ImagePlus, title: "Add your own", text: uploadsEnabled ? "From your library, or upload" : "From your media library", onClick: openPicker },
                { key: "photo", icon: Palette, title: "Design a photo", text: "Pick a style and add words", onClick: () => onMake("photo") },
                { key: "video", icon: Clapperboard, title: "Make a video", text: "A short Reel with moving words", onClick: () => onMake("video") },
              ].map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={o.onClick}
                  disabled={!!opening}
                  className="flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border-strong px-3 py-5 text-center transition-colors hover:border-primary hover:bg-subtle disabled:opacity-60"
                >
                  <span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
                    {opening === o.key ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <o.icon className="size-4" aria-hidden />}
                  </span>
                  <span className="text-sm font-medium text-fg">{o.title}</span>
                  <span className="text-xs text-muted">{o.text}</span>
                </button>
              ))}
            </div>
          )
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {selected.map((m, i) => (
              <li key={m.id} className="group relative overflow-hidden rounded-2xl border border-border">
                <MediaThumb asset={m} className="aspect-square" />
                {i === 0 && <span className="absolute top-1.5 left-1.5 rounded bg-zinc-900/75 px-1.5 py-0.5 text-[10px] font-medium text-white">Cover</span>}
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Remove ${m.fileName}`}
                    onClick={() => onChange(selected.filter((s) => s.id !== m.id).map((s) => s.id))}
                    className="absolute top-1.5 right-1.5 rounded-full bg-zinc-900/75 p-1.5 text-white opacity-100 transition pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100"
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
          title="Add your own photos or videos"
          description="Pick from your library or upload new files. The first one you pick is the cover."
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
          <MediaUploader compact disabled={!uploadsEnabled} onUploaded={(m) => { onUploaded(m); setPicked((p) => [...p, m.id]); }} />
          {library.length > 0 && (
            <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
              {library.map((m) => {
                const idx = picked.indexOf(m.id);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => setPicked((p) => (idx >= 0 ? p.filter((x) => x !== m.id) : [...p, m.id]))}
                      className={cn("relative block w-full overflow-hidden rounded-2xl border-2 text-left", idx >= 0 ? "border-primary" : "border-transparent")}
                      aria-pressed={idx >= 0}
                      title={`${m.fileName} · ${mediaMeta(m)}`}
                    >
                      <MediaThumb asset={m} className="aspect-square" />
                      {idx >= 0 && <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-fg">{idx + 1}</span>}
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
  timeZone,
  bestTimes,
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
  /** The post's zone (its account's), which the field, the suggested times and the labels use. */
  timeZone: string;
  bestTimes: BestTimeChip[];
  errors: number;
  dirty: boolean;
  campaignId: string;
  setCampaignId: (v: string) => void;
  persist: () => Promise<string | null>;
  text: string;
}) {
  // The picked moment, kept as a moment: switching the account shows it in the new zone instead of moving it.
  const [picked, setPicked] = React.useState(() => pickMoment(item?.scheduledAt ?? null, timeZone));
  const when = fieldValue(picked, timeZone);
  const timeNotice = zoneChangeNotice(picked, timeZone) ?? (picked.zone === timeZone ? skippedTimeNotice(picked) : null);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [publishedOpen, setPublishedOpen] = React.useState(false);
  const submit = useAction(submitForReview);
  const approve = useAction(approveContent);
  const reject = useAction(rejectContent, { onSuccess: () => setRejectOpen(false) });
  const schedule = useAction(scheduleContent);
  const now = useAction(publishNow);
  const unschedule = useAction(unscheduleContent);
  const autoFinish = useAction(finishAutomatically);
  const retry = useAction(retryPublish);
  const mark = useAction(markPublished, { onSuccess: () => setPublishedOpen(false) });
  const status = item?.status ?? "draft";
  const needsApproval = options.requireApproval && !["approved", "scheduled"].includes(status) && !(status === "failed");
  const blockedReason =
    !options.emailVerified ? "Verify your email to schedule posts." : !account ? "Choose an account in step 1." : route.mode === "blocked" ? route.text : errors ? "Fix the checks above first." : null;

  const withSave = async (fn: (id: string) => Promise<unknown>) => {
    const id = await persist();
    if (id) await fn(id);
  };
  // Labels name the zone as it is at the time shown (GMT or BST), not as it is today.
  const shownAt = status === "published" && item?.publishedAt ? new Date(item.publishedAt) : (picked.at ?? undefined);

  return (
    <Card>
      <CardHeader
        title="Schedule or post"
        description={item?.scheduledAt && status === "scheduled" ? `Scheduled for ${formatWithZone(item.scheduledAt, timeZone)}` : `Times shown in ${timeZoneLabel(timeZone, shownAt)}`}
      />
      <CardBody className="space-y-4">
        <div className={cn("flex gap-2.5 rounded-lg px-3 py-2.5 text-xs", route.mode === "direct" ? "bg-success-soft text-success" : route.mode === "blocked" ? "bg-danger-soft text-danger" : route.mode === "none" ? "bg-subtle text-muted" : "bg-info-soft text-info")}>
          <Send className="mt-0.5 size-3.5 shrink-0" />
          <span>{route.text}</span>
        </div>

        {item?.autoFinish && options.can.publish && (
          <div className="space-y-2.5 rounded-lg bg-info-soft px-3 py-3 text-xs text-info">
            <p className="flex gap-2.5">
              <WandSparkles className="mt-0.5 size-3.5 shrink-0" />
              <span>Fully automatic mode can finish this plan post: it fixes claims it can&apos;t confirm, makes its {item.format === "reel" || item.format === "video" ? "video" : "photo"} and schedules it at its planned time.</span>
            </p>
            <Button size="sm" variant="secondary" loading={autoFinish.pending} onClick={() => withSave((id) => autoFinish.run({ id }))}>
              <WandSparkles /> Finish automatically
            </Button>
          </div>
        )}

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
              <CheckCircle2 className="size-4" /> {item?.simulated ? "Simulated publish" : "Published"} {item?.publishedAt && formatInZone(item.publishedAt, timeZone)}
            </p>
            {item?.simulated && <p className="text-xs text-muted">Demo account: nothing was sent to a platform.</p>}
            {item?.publishMode === "reminder" && <p className="text-xs text-muted">Marked as published manually.</p>}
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
              <div className="space-y-2 rounded-2xl border border-info/20 bg-info-soft p-3">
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
                {blockedReason && blockedReason !== "Choose an account in step 1." && <BlockedReason>{blockedReason}</BlockedReason>}
                <Button className="w-full" loading={submit.pending || false} disabled={!!blockedReason && blockedReason !== "Choose an account in step 1."} onClick={() => withSave((id) => submit.run({ id }))}>
                  <Send /> Submit for approval
                </Button>
              </div>
            ) : options.can.publish ? (
              <div className="space-y-3">
                <div>
                  <Field label={status === "scheduled" ? "Reschedule" : "Schedule for"} htmlFor="when" hint={timeZoneLabel(timeZone, picked.at ?? undefined)}>
                    <Input id="when" type="datetime-local" value={when} onChange={(e) => setPicked(pickTyped(e.target.value, timeZone))} />
                  </Field>
                  {/* Read out when another account changes the zone the time shows in, or a typed time doesn't exist. */}
                  <p role="status" className="flex items-start gap-1.5 text-xs text-info [&:not(:empty)]:mt-2">
                    {timeNotice && (
                      <>
                        <Info className="mt-px size-3.5 shrink-0" /> {timeNotice}
                      </>
                    )}
                  </p>
                </div>
                {bestTimes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted">Suggested:</span>
                    {bestTimes.map((b) => (
                      <Tooltip key={b.label} content={`From ${account ? "this account's" : "your"} posting history, in ${zoneCity(timeZone)} time (${b.confidence} confidence). Picks the next one.`}>
                        <button
                          type="button"
                          onClick={() => {
                            // At least 15 minutes ahead, so there's time to schedule it.
                            const at = nextWeekdayAt(b.day, b.startHour, timeZone, new Date(Date.now() + 15 * 60_000));
                            if (at) setPicked(pickMoment(at, timeZone));
                          }}
                          className="rounded-md border border-border bg-surface px-2 py-0.5 text-xs text-fg-2 hover:border-primary hover:text-primary"
                        >
                          {b.label}
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                )}
                {blockedReason && <BlockedReason>{blockedReason}</BlockedReason>}
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    disabled={!picked.at || !!blockedReason}
                    loading={schedule.pending}
                    onClick={() => {
                      const at = picked.at;
                      if (at) withSave((id) => schedule.run({ id, scheduledAt: at }));
                    }}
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
                {status === "failed" && (
                  <Button variant="ghost" size="sm" onClick={() => setPublishedOpen(true)}>
                    <Check /> Already on the platform? Mark as published
                  </Button>
                )}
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
        <DialogContent title="Mark as published" description="Confirm the post is on the platform. Add its link so analytics and reports can reference it.">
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

function BlockedReason({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-warning">
      <AlertTriangle className="mt-px size-3.5 shrink-0" /> {children}
    </p>
  );
}

function ItemMenu({ item }: { item: StudioItem }) {
  const router = useRouter();
  const dup = useAction(duplicateContent, { onSuccess: (r) => router.push(`/app/studio/${(r.data as { id: string }).id}`) });
  const cancel = useAction(cancelContent);
  const del = useAction(deleteContent, { onSuccess: () => router.push("/app/calendar?view=list") });
  const [confirm, setConfirm] = React.useState<"delete" | "cancel" | null>(null);
  const moreRef = React.useRef<HTMLButtonElement>(null);
  // Opened from a menu item, so there's no DialogTrigger to return focus to.
  const refocus = (e: Event) => {
    e.preventDefault();
    moreRef.current?.focus();
  };
  const close = (o: boolean) => {
    if (!o) setConfirm(null);
  };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={moreRef} variant="secondary" size="icon" aria-label="More actions">
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => dup.run({ id: item.id })}>
            <CopyPlus /> Duplicate
          </MenuItem>
          {!["published", "publishing", "cancelled"].includes(item.status) && (
            <MenuItem onSelect={() => setConfirm("cancel")}>
              <Ban /> Cancel post…
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem destructive onSelect={() => setConfirm("delete")}>
            <Trash2 /> Delete…
          </MenuItem>
        </MenuContent>
      </Menu>
      <Dialog open={confirm === "delete"} onOpenChange={close}>
        <DialogContent
          title="Delete this post?"
          description={item.status === "published" ? "This removes it from RF Media only. It stays live on the platform." : "This deletes the post, its versions and history. This can't be undone."}
          onCloseAutoFocus={refocus}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)} disabled={del.pending}>
                Keep post
              </Button>
              <Button variant="danger" loading={del.pending} onClick={() => del.run({ id: item.id })}>
                Delete post
              </Button>
            </>
          }
        />
      </Dialog>
      <Dialog open={confirm === "cancel"} onOpenChange={close}>
        <DialogContent
          title="Cancel this post?"
          description="It's removed from the schedule and marked Cancelled, so it won't be published."
          onCloseAutoFocus={refocus}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)} disabled={cancel.pending}>
                Keep post
              </Button>
              <Button
                variant="danger"
                loading={cancel.pending}
                onClick={async () => {
                  const r = await cancel.run({ id: item.id });
                  if (r?.ok) setConfirm(null);
                }}
              >
                Cancel post
              </Button>
            </>
          }
        />
      </Dialog>
    </>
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
  const restore = useAction(restoreVersion);
  const comment = useAction(addComment);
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
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a comment" aria-label="Comment" className="min-w-0" />
            <Button type="submit" variant="secondary" loading={comment.pending}>
              Comment
            </Button>
          </form>
          {item.activities.length === 0 && <p className="text-[13px] text-muted">No activity yet. Comments, approvals and schedule changes will show here.</p>}
          <ol className="max-h-72 space-y-3 overflow-y-auto scrollbar-thin">
            {item.activities.map((a) => (
              <li key={a.id} className="text-[13px]">
                <p className="text-fg-2">
                  <span className="font-medium text-fg">{a.by}</span> {ACTION_LABEL[a.action] ?? a.action}
                  {/* "12 seconds ago" can tick over between the server render and the browser's. */}
                  <span className="text-faint" suppressHydrationWarning> · {relativeTime(a.createdAt)}</span>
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
                    <span className="text-muted" suppressHydrationWarning>
                      {" "}
                      · {v.by} · {relativeTime(v.createdAt)}
                    </span>
                  </span>
                  {i === 0 ? (
                    <Badge>Current</Badge>
                  ) : (
                    !readOnly && (
                      <ConfirmDialog
                        trigger={
                          <Button size="sm" variant="ghost">
                            Restore
                          </Button>
                        }
                        title={`Restore v${v.versionNumber}?`}
                        description="This replaces the saved title, hook, caption, script, call to action, hashtags and alt text with this version. Other versions stay in history."
                        destructive={false}
                        confirmLabel="Restore"
                        onConfirm={() => restore.run({ id: item.id, versionNumber: v.versionNumber })}
                      />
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
