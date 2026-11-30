"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Sparkles, X } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { GOALS, LANGUAGES, TONES } from "@/lib/content";
import { FORMAT_LABELS, FORMATS, getPlatform } from "@/lib/platforms";
import { HASHTAG_PREFS, MAX_POSTS_PER_DAY, PLAN_BATCH_LEAD_DAYS, PLAN_BATCH_POSTS, PLAN_CATEGORIES, PLAN_LENGTHS, planFormat, type HashtagPref } from "@/lib/content-plan";
import { cn } from "@/lib/utils";
import { createContentPlan } from "./actions";

type Account = { id: string; platform: string; name: string; isDemo: boolean };
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const MAX_ACCOUNTS = 4;

export function PlanForm({
  accounts,
  pillars,
  campaigns,
  defaults,
  ai,
  bestTimesKnown,
  automatic = false,
}: {
  accounts: Account[];
  pillars: { id: string; name: string }[];
  campaigns: { id: string; name: string }[];
  defaults: { tone: string; language: string; startDate: string; minDate: string };
  ai: { used: number; limit: number };
  bestTimesKnown: boolean;
  /** Fully automatic mode: posts are finished and scheduled without review. */
  automatic?: boolean;
}) {
  const router = useRouter();
  const [accountIds, setAccountIds] = React.useState<string[]>(() => accounts.slice(0, 1).map((a) => a.id));
  const [days, setDays] = React.useState<(typeof PLAN_LENGTHS)[number]>(7);
  const [startDate, setStartDate] = React.useState(defaults.startDate);
  const [postsPerDay, setPostsPerDay] = React.useState(1);
  const [categories, setCategories] = React.useState<string[]>(() => (pillars.length ? pillars.map((p) => `pillar:${p.id}`) : ["tip", "spotlight", "faq", "engage"]));
  const [goal, setGoal] = React.useState("engagement");
  const [tone, setTone] = React.useState(defaults.tone);
  const [language, setLanguage] = React.useState(defaults.language);
  const [format, setFormat] = React.useState("auto");
  const [videos, setVideos] = React.useState(true);
  const [length, setLength] = React.useState<"short" | "medium" | "long">("medium");
  const [hashtags, setHashtags] = React.useState<HashtagPref>("recommended");
  const [cta, setCta] = React.useState("");
  const [timeMode, setTimeMode] = React.useState<"best" | "custom">("best");
  const [times, setTimes] = React.useState<string[]>(["10:00"]);
  const [notes, setNotes] = React.useState("");
  const [campaignId, setCampaignId] = React.useState("");
  const [name, setName] = React.useState("");
  const { run, pending, fieldErrors } = useAction(createContentPlan, { onSuccess: (r) => router.push(`/app/studio/plan/${(r.data as { id: string }).id}`) });

  const left = Math.max(0, ai.limit - ai.used);
  const perDay = postsPerDay * accountIds.length;
  const total = days * perDay;
  // A long plan is made in batches of whole days (lib/content-plan-create): the first now, the rest later.
  const firstDays = perDay ? Math.min(days, Math.max(1, Math.floor(PLAN_BATCH_POSTS / perDay))) : days;
  const first = firstDays * perDay;
  const later = total - first;
  const toggleAccount = (id: string) => setAccountIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_ACCOUNTS ? s : [...s, id]));
  const toggleCategory = (key: string) => setCategories((s) => (s.includes(key) ? s.filter((x) => x !== key) : [...s, key]));
  const customTimes = times.slice(0, postsPerDay);
  const timesValid = timeMode === "best" || (customTimes.length === postsPerDay && new Set(customTimes).size === customTimes.length && customTimes.every((t) => /^\d{2}:\d{2}$/.test(t)));

  // Keep one time box per post per day.
  React.useEffect(() => {
    setTimes((t) => (t.length >= postsPerDay ? t : [...t, ...["18:00", "13:00", "20:00"].filter((x) => !t.includes(x)).slice(0, postsPerDay - t.length)]));
  }, [postsPerDay]);

  if (accounts.length === 0) {
    return (
      <Card>
        <CardBody className="py-10 text-center text-sm text-muted">
          Connect a social account first, then come back to plan posts for it.{" "}
          <Link href="/app/accounts" className="font-medium text-primary hover:underline">
            Connect an account
          </Link>
        </CardBody>
      </Card>
    );
  }

  const submit = () =>
    run({
      name,
      accountIds,
      days,
      startDate,
      postsPerDay,
      categories,
      goal,
      tone,
      language,
      format: format as never,
      videos,
      length,
      hashtags,
      cta,
      times: timeMode === "custom" ? customTimes : [],
      notes,
      campaignId: campaignId || null,
    });

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <Card>
          <CardHeader title="1 · Accounts and dates" description={`Choose up to ${MAX_ACCOUNTS} accounts. Each account gets its own posts.`} />
          <CardBody className="space-y-5">
            <div className="grid gap-2 sm:grid-cols-2">
              {fieldErrors.accountIds && <p className="text-xs text-danger sm:col-span-2">{fieldErrors.accountIds[0]}</p>}
              {accounts.map((a) => {
                const on = accountIds.includes(a.id);
                const disabled = !on && accountIds.length >= MAX_ACCOUNTS;
                return (
                  <label
                    key={a.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-2xl border p-2.5 text-sm transition-colors",
                      on ? "border-primary/40 bg-primary-soft/50" : "border-border hover:bg-subtle",
                      disabled && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={on} disabled={disabled} onChange={() => toggleAccount(a.id)} />
                    <PlatformIcon platform={a.platform} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-fg">{a.name}</span>
                      <span className="block text-xs text-muted">
                        {getPlatform(a.platform).name} · {FORMAT_LABELS[planFormat(a.platform, format === "auto" ? "" : format)]}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Length" htmlFor="pl-days">
                <Select id="pl-days" value={days} onChange={(e) => setDays(Number(e.target.value) as (typeof PLAN_LENGTHS)[number])}>
                  {PLAN_LENGTHS.map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Start date" htmlFor="pl-start" error={fieldErrors.startDate}>
                <Input id="pl-start" type="date" min={defaults.minDate} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </Field>
              <Field label="Posts per day, per account" htmlFor="pl-ppd">
                <Select id="pl-ppd" value={postsPerDay} onChange={(e) => setPostsPerDay(Number(e.target.value))}>
                  {Array.from({ length: MAX_POSTS_PER_DAY }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-1.5 text-[13px] font-medium text-fg">Posting times</legend>
              <div className="flex flex-wrap gap-2">
                {(["best", "custom"] as const).map((m) => (
                  <label key={m} className={cn("flex cursor-pointer items-center gap-2 rounded-2xl border px-3 py-2 text-sm", timeMode === m ? "border-primary/40 bg-primary-soft/50" : "border-border hover:bg-subtle")}>
                    <input type="radio" name="pl-time-mode" className="accent-[var(--color-primary)]" checked={timeMode === m} onChange={() => setTimeMode(m)} />
                    {m === "best" ? "Best times" : "Choose times"}
                  </label>
                ))}
              </div>
              {timeMode === "best" ? (
                <p className="text-xs text-muted">
                  {bestTimesKnown
                    ? "Uses the best-performing time windows from your own posts."
                    : "Not enough post data for best times yet, so posts go out at 10:00, 18:00 and 13:00. Choose times to set your own."}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {customTimes.map((t, i) => (
                    <Input
                      key={i}
                      type="time"
                      aria-label={`Time ${i + 1}`}
                      className="w-32"
                      value={t}
                      onChange={(e) => setTimes((s) => s.map((x, j) => (j === i ? e.target.value : x)))}
                    />
                  ))}
                  {!timesValid && <p className="w-full text-xs text-danger">Give each post a different time.</p>}
                </div>
              )}
            </fieldset>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="2 · What to post" description="Posts rotate through the categories you pick, so the mix stays even." />
          <CardBody className="space-y-5">
            <div>
              {fieldErrors.categories && <p className="mb-2 text-xs text-danger">{fieldErrors.categories[0]}</p>}
              {pillars.length > 0 && (
                <>
                  <p className="mb-1.5 text-xs font-medium text-muted">Your content pillars</p>
                  <div className="mb-3 flex flex-wrap gap-2">
                    {pillars.map((p) => (
                      <Chip key={p.id} on={categories.includes(`pillar:${p.id}`)} onClick={() => toggleCategory(`pillar:${p.id}`)}>
                        {p.name}
                      </Chip>
                    ))}
                  </div>
                  <p className="mb-1.5 text-xs font-medium text-muted">Post types</p>
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {PLAN_CATEGORIES.map((c) => (
                  <Chip key={c.key} on={categories.includes(c.key)} onClick={() => toggleCategory(c.key)} title={c.hint}>
                    {c.label}
                  </Chip>
                ))}
              </div>
            </div>
            <Field label="Notes for the AI" htmlFor="pl-notes" optional hint="Themes, events or products to focus on, e.g. “Diwali gift boxes in the second week”. Only facts you give here or in your brand profile are used.">
              <Textarea id="pl-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className="min-h-20" />
            </Field>
          </CardBody>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader title="3 · Style" />
          <CardBody className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <Field label="Goal" htmlFor="pl-goal">
              <Select id="pl-goal" value={goal} onChange={(e) => setGoal(e.target.value)}>
                {GOALS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label} — {g.description}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Format" htmlFor="pl-format" hint="If an account doesn't support it, its main format is used.">
              <Select id="pl-format" value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="auto">Each platform's main format</option>
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABELS[f]}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border p-3 text-sm sm:col-span-2 xl:col-span-1 2xl:col-span-2">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={videos} onChange={(e) => setVideos(e.target.checked)} />
              <span>
                <span className="block font-medium text-fg">Include videos</span>
                <span className="mt-0.5 block text-xs text-muted">
                  {automatic
                    ? "About 1 in 3 posts becomes a Reel or video. Its video is made automatically from the post's words."
                    : "About 1 in 3 posts becomes a Reel or video. When the drafts are written, make the videos on the plan page with one click."}
                </span>
              </span>
            </label>
            <Field label="Tone" htmlFor="pl-tone">
              <Select id="pl-tone" value={tone} onChange={(e) => setTone(e.target.value)}>
                {TONES.map((t) => (
                  <option key={t} value={t}>
                    {cap(t)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Language" htmlFor="pl-lang">
              <Select id="pl-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </Select>
            </Field>
            <Field label="Caption length" htmlFor="pl-length">
              <Select id="pl-length" value={length} onChange={(e) => setLength(e.target.value as typeof length)}>
                <option value="short">Short</option>
                <option value="medium">Medium</option>
                <option value="long">Long</option>
              </Select>
            </Field>
            <Field label="Hashtags" htmlFor="pl-tags">
              <Select id="pl-tags" value={hashtags} onChange={(e) => setHashtags(e.target.value as HashtagPref)}>
                {HASHTAG_PREFS.map((h) => (
                  <option key={h.value} value={h.value}>
                    {h.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Call to action" htmlFor="pl-cta" optional hint="Leave blank to use your brand's preferred CTAs.">
              <Input id="pl-cta" value={cta} onChange={(e) => setCta(e.target.value)} maxLength={200} placeholder="e.g. DM us to book" />
            </Field>
            {campaigns.length > 0 && (
              <Field label="Campaign" htmlFor="pl-campaign" optional>
                <Select id="pl-campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                  <option value="">None</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Plan name" htmlFor="pl-name" optional>
              <Input id="pl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={`${days}-day plan`} />
            </Field>
          </CardBody>
        </Card>

        <div>
          <Button className="w-full" size="lg" loading={pending} disabled={!accountIds.length || !categories.length || !timesValid || first > left} onClick={submit}>
            <Sparkles /> {pending ? "Planning topics…" : `Create ${total} draft${total === 1 ? "" : "s"}`}
          </Button>
          <p className="mt-2 text-center text-xs text-muted">
            {first > left
              ? `This needs ${first} AI generations${later ? ` for its first ${firstDays} days` : ""} and you have ${left} left this month.`
              : later
                ? `Writes the first ${firstDays} days now (${first} of your ${left} AI generations left this month). The other ${later} posts are added ${PLAN_BATCH_LEAD_DAYS} days before they're due, so every day gets its posts.${automatic ? " Fully automatic mode is on, so each post is scheduled as soon as it's ready." : ""}`
              : automatic
                ? `Uses up to ${total} of your ${left} AI generations left this month (finishing a post can use one or two more). Fully automatic mode is on, so each post is scheduled as soon as it's ready.`
                : `Uses up to ${total} of your ${left} AI generations left this month. Posts are saved as drafts on their dates. Nothing is published until you approve and schedule it.`}
          </p>
        </div>
      </div>
    </div>
  );
}

function Chip({ on, onClick, title, children }: { on: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[13px] transition-colors",
        on ? "border-primary/40 bg-primary-soft text-primary" : "border-border text-fg-2 hover:bg-subtle",
      )}
    >
      {on ? <X className="size-3" /> : <Plus className="size-3" />}
      {children}
    </button>
  );
}
