"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ChoiceChips, TagInput } from "@/components/tag-input";
import { LocalTimePreview, TimeZoneSelect } from "@/components/time-zone-select";
import { useAction } from "@/components/use-action";
import { BUSINESS_CATEGORIES, GOALS, LANGUAGES, TONES } from "@/lib/content";
import { canonicalTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { completeOnboarding, createWorkspaceAction, saveOnboardingBrand } from "./actions";

const STEPS = ["Business", "Audience & goals", "Brand voice", "Connect"] as const;

export function OnboardingWizard({
  userName,
  resumeWorkspaceId,
  mode = "first",
}: {
  userName: string;
  resumeWorkspaceId: string | null;
  /** "new" when an existing user adds another workspace from the switcher. */
  mode?: "first" | "new";
}) {
  const router = useRouter();
  const [step, setStep] = React.useState(resumeWorkspaceId ? 1 : 0);
  const [exitTo, setExitTo] = React.useState<string | null>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  // Each step is its own form and unmounts on Continue, so move focus to the new step's heading.
  // Compared against the previous step (not a first-render flag) so StrictMode's replayed effect
  // does nothing and the first field keeps its autofocus.
  const prevStep = React.useRef(step);
  React.useEffect(() => {
    if (prevStep.current === step) return;
    prevStep.current = step;
    headingRef.current?.focus({ preventScroll: true });
    const el = cardRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  }, [step]);
  const [business, setBusiness] = React.useState({
    name: "",
    category: "",
    website: "",
    timezone: "Asia/Kolkata",
  });
  // The browser's zone is only known in the browser, so the server renders the default and the zone is
  // filled in after mount, under its current name (Chrome reports India's zone as Asia/Calcutta).
  React.useEffect(() => {
    const detected = canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    if (detected) setBusiness((b) => ({ ...b, timezone: detected }));
  }, []);
  const [audience, setAudience] = React.useState({ audienceDescription: "", location: "", goals: ["engagement"] as string[] });
  const [voice, setVoice] = React.useState({
    tone: "friendly",
    languages: ["English"] as string[],
    productsServices: [] as string[],
    ctaPreferences: [] as string[],
    avoidTerms: [] as string[],
  });

  const create = useAction(createWorkspaceAction, { onSuccess: () => setStep(1) });
  const save = useAction(saveOnboardingBrand);
  const finish = useAction(completeOnboarding);

  const done = async (path: string) => {
    setExitTo(path);
    const r = await finish.run(undefined);
    if (r?.ok) {
      router.push(path);
      router.refresh();
    }
  };

  return (
    <div>
      <p className="text-sm font-medium text-primary">{mode === "new" ? "New workspace" : `Welcome, ${userName}`}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">{mode === "new" ? "Set up a new workspace" : "Let's set up your workspace"}</h1>
      <p className="mt-1.5 text-sm text-muted">
        {mode === "new"
          ? "Add another brand or client. Your answers give the AI context so suggestions fit this business. You can change everything later."
          : "This takes about two minutes. Your answers give the AI context so suggestions fit your business. You can change everything later."}
      </p>

      {/* Phones show the current step here; the labels below are visually hidden there but still announced. */}
      <p className="mt-6 text-[13px] text-muted sm:hidden" aria-hidden>
        Step {step + 1} of {STEPS.length} · <span className="font-medium text-fg">{STEPS[step]}</span>
      </p>
      <ol className="mt-3 grid grid-cols-4 gap-2 sm:mt-8" aria-label="Progress">
        {STEPS.map((label, i) => (
          <li key={label} className="space-y-2" aria-current={i === step ? "step" : undefined}>
            <div className={cn("h-1 rounded-full", i <= step ? "bg-primary" : "bg-border")} />
            <p className={cn("sr-only text-xs sm:not-sr-only", i === step ? "font-medium text-fg" : "text-muted")}>
              {i + 1}. {label}
            </p>
          </li>
        ))}
      </ol>

      <div ref={cardRef} className="mt-6 scroll-mt-4">
        <Card className="p-5 sm:p-7">
          {step === 0 && (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                create.run(business);
              }}
            >
              <StepTitle
                headingRef={headingRef}
                title="Tell us about your business"
                description={mode === "new" ? "This becomes the workspace name." : "This becomes your workspace. Agencies can add more workspaces later."}
              />
              <Field label="Business or brand name" htmlFor="name" error={create.fieldErrors.name}>
                <Input id="name" value={business.name} onChange={(e) => setBusiness({ ...business, name: e.target.value })} placeholder="e.g. Bloom Dental Clinic" autoFocus required />
              </Field>
              <Field label="Category" htmlFor="category" error={create.fieldErrors.category}>
                <Select id="category" value={business.category} onChange={(e) => setBusiness({ ...business, category: e.target.value })} required>
                  <option value="">Choose a category</option>
                  {BUSINESS_CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Website" htmlFor="website" optional error={create.fieldErrors.website}>
                  <Input id="website" type="url" value={business.website} onChange={(e) => setBusiness({ ...business, website: e.target.value })} placeholder="https://" />
                </Field>
                <Field
                  label="Time zone"
                  htmlFor="tz"
                  error={create.fieldErrors.timezone}
                  tip="Posts are scheduled in this time zone, and the calendar and post lists show it. If an account's audience is somewhere else, you can give that account its own zone later, on the Accounts page."
                >
                  <TimeZoneSelect
                    id="tz"
                    value={business.timezone}
                    onChange={(timezone) => setBusiness({ ...business, timezone })}
                    aria-describedby={create.fieldErrors.timezone ? "tz-msg" : undefined}
                    aria-invalid={create.fieldErrors.timezone ? true : undefined}
                  />
                  <LocalTimePreview timezone={business.timezone} />
                </Field>
              </div>
              <div className="flex justify-end pt-2">
                <Button type="submit" loading={create.pending}>
                  Continue <ArrowRight />
                </Button>
              </div>
            </form>
          )}

          {step === 1 && (
            <form
              className="space-y-5"
              onSubmit={async (e) => {
                e.preventDefault();
                const r = await save.run(audience);
                if (r?.ok) setStep(2);
              }}
            >
              <StepTitle headingRef={headingRef} title="Who are you trying to reach?" description="Be specific — “working parents in Chennai who want quick healthy meals” beats “everyone”." />
              <Field label="Target audience" htmlFor="aud">
                <Textarea id="aud" value={audience.audienceDescription} onChange={(e) => setAudience({ ...audience, audienceDescription: e.target.value })} placeholder="Describe your ideal customer, their needs and what they care about." />
              </Field>
              <Field label="Location" htmlFor="loc" optional hint="Helpful for local businesses.">
                <Input id="loc" value={audience.location} onChange={(e) => setAudience({ ...audience, location: e.target.value })} placeholder="e.g. Chennai, Tamil Nadu" />
              </Field>
              <Field
                label="Main goals"
                error={save.fieldErrors.goals}
                hint={
                  <>
                    Pick up to three. Recommendations are prioritised around these.{" "}
                    <span aria-live="polite">
                      {audience.goals.length} of 3 selected{audience.goals.length >= 3 ? " — deselect one to choose another." : "."}
                    </span>
                  </>
                }
              >
                <div role="group" aria-label="Main goals">
                  <ChoiceChips
                    multiple
                    options={GOALS.map((g) => ({ value: g.value, label: g.label, description: g.description }))}
                    value={audience.goals}
                    onChange={(goals) => {
                      // Ignore a fourth pick instead of silently dropping the first one.
                      if (goals.length <= 3) setAudience({ ...audience, goals });
                    }}
                  />
                </div>
              </Field>
              <StepNav onBack={resumeWorkspaceId ? undefined : () => setStep(0)} pending={save.pending} onSkip={() => setStep(2)} />
            </form>
          )}

          {step === 2 && (
            <form
              className="space-y-5"
              onSubmit={async (e) => {
                e.preventDefault();
                const r = await save.run(voice);
                if (r?.ok) setStep(3);
              }}
            >
              <StepTitle headingRef={headingRef} title="How should your brand sound?" description="The AI studio uses this as context for every suggestion." />
              <Field label="Tone of voice">
                <div role="group" aria-label="Tone of voice">
                  <ChoiceChips options={TONES.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))} value={[voice.tone]} onChange={(v) => setVoice({ ...voice, tone: v[0] ?? "friendly" })} />
                </div>
              </Field>
              <Field label="Languages" error={save.fieldErrors.languages}>
                <div role="group" aria-label="Languages">
                  <ChoiceChips multiple options={LANGUAGES.map((l) => ({ value: l, label: l }))} value={voice.languages} onChange={(languages) => setVoice({ ...voice, languages })} />
                </div>
              </Field>
              <Field label="Products or services" htmlFor="ps" hint="Press Enter after each one.">
                <TagInput id="ps" value={voice.productsServices} onChange={(productsServices) => setVoice({ ...voice, productsServices })} placeholder="e.g. Teeth whitening" />
              </Field>
              <Field label="Preferred calls to action" htmlFor="cta" optional>
                <TagInput id="cta" value={voice.ctaPreferences} onChange={(ctaPreferences) => setVoice({ ...voice, ctaPreferences })} placeholder="e.g. Book a free consultation" />
              </Field>
              <Field label="Words or topics to avoid" htmlFor="avoid" optional hint="The AI won't use these, and drafts containing them are flagged for review.">
                <TagInput id="avoid" value={voice.avoidTerms} onChange={(avoidTerms) => setVoice({ ...voice, avoidTerms })} placeholder="e.g. cheap, guaranteed" />
              </Field>
              <StepNav onBack={() => setStep(1)} pending={save.pending} onSkip={() => setStep(3)} />
            </form>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <StepTitle headingRef={headingRef} title="Connect a social account" description="Connecting lets us import your analytics and run an audit. We use official platform sign-in — we never see your password." />
              <div className="rounded-lg border border-border bg-subtle p-4">
                <ul className="space-y-2 text-sm text-fg-2">
                  {["See exactly which permissions are requested, and why", "Disconnect any time — stored tokens are deleted", "Connect more accounts later from Settings → Accounts"].map((t) => (
                    <li key={t} className="flex gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
                <Button variant="ghost" disabled={finish.pending} onClick={() => setStep(2)}>
                  <ArrowLeft /> Back
                </Button>
                {/* Reversed on phones so the primary action comes first. */}
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <Button variant="secondary" loading={finish.pending && exitTo === "/app"} disabled={finish.pending} onClick={() => done("/app")}>
                    Skip for now
                  </Button>
                  <Button loading={finish.pending && exitTo === "/app/accounts"} disabled={finish.pending} onClick={() => done("/app/accounts")}>
                    <Plug /> Connect accounts
                  </Button>
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function StepTitle({ title, description, headingRef }: { title: string; description: string; headingRef?: React.Ref<HTMLHeadingElement> }) {
  return (
    <div className="pb-1">
      <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted">{description}</p>
    </div>
  );
}

function StepNav({ onBack, onSkip, pending }: { onBack?: () => void; onSkip: () => void; pending: boolean }) {
  return (
    <div className="flex items-center justify-between pt-2">
      {onBack ? (
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft /> Back
        </Button>
      ) : (
        <span />
      )}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onSkip}>
          Skip
        </Button>
        <Button type="submit" loading={pending}>
          Continue <ArrowRight />
        </Button>
      </div>
    </div>
  );
}
