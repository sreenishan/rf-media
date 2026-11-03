"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ChoiceChips, TagInput } from "@/components/tag-input";
import { useAction } from "@/components/use-action";
import { BUSINESS_CATEGORIES, GOALS, LANGUAGES, TONES } from "@/lib/content";
import { cn } from "@/lib/utils";
import { completeOnboarding, createWorkspaceAction, saveOnboardingBrand } from "./actions";

const STEPS = ["Business", "Audience & goals", "Brand voice", "Connect"] as const;

export function OnboardingWizard({ userName, resumeWorkspaceId }: { userName: string; resumeWorkspaceId: string | null }) {
  const router = useRouter();
  const [step, setStep] = React.useState(resumeWorkspaceId ? 1 : 0);
  const [business, setBusiness] = React.useState({
    name: "",
    category: "",
    website: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
  });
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
    const r = await finish.run(undefined);
    if (r?.ok) {
      router.push(path);
      router.refresh();
    }
  };

  return (
    <div>
      <p className="text-sm font-medium text-primary">Welcome, {userName}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Let's set up your workspace</h1>
      <p className="mt-1.5 text-sm text-muted">
        This takes about two minutes. Your answers give the AI context so suggestions fit your business. You can change everything later.
      </p>

      <ol className="mt-8 grid grid-cols-4 gap-2" aria-label="Progress">
        {STEPS.map((label, i) => (
          <li key={label} className="space-y-2">
            <div className={cn("h-1 rounded-full", i <= step ? "bg-primary" : "bg-border")} />
            <p className={cn("hidden text-xs sm:block", i === step ? "font-medium text-fg" : "text-muted")}>
              {i + 1}. {label}
            </p>
          </li>
        ))}
      </ol>

      <Card className="mt-6 p-5 sm:p-7">
        {step === 0 && (
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              create.run(business);
            }}
          >
            <StepTitle title="Tell us about your business" description="This becomes your workspace. Agencies can add more workspaces later." />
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
              <Field label="Timezone" htmlFor="tz" tip="Used for scheduling and best-time analysis. Times are always shown with this timezone.">
                <Input id="tz" value={business.timezone} onChange={(e) => setBusiness({ ...business, timezone: e.target.value })} />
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
            <StepTitle title="Who are you trying to reach?" description="Be specific — “working parents in Chennai who want quick healthy meals” beats “everyone”." />
            <Field label="Target audience" htmlFor="aud">
              <Textarea id="aud" value={audience.audienceDescription} onChange={(e) => setAudience({ ...audience, audienceDescription: e.target.value })} placeholder="Describe your ideal customer, their needs and what they care about." />
            </Field>
            <Field label="Location" htmlFor="loc" optional hint="Helpful for local businesses.">
              <Input id="loc" value={audience.location} onChange={(e) => setAudience({ ...audience, location: e.target.value })} placeholder="e.g. Chennai, Tamil Nadu" />
            </Field>
            <Field label="Main goals" error={save.fieldErrors.goals} hint="Pick up to three. Recommendations are prioritised around these.">
              <ChoiceChips
                multiple
                options={GOALS.map((g) => ({ value: g.value, label: g.label, description: g.description }))}
                value={audience.goals}
                onChange={(goals) => setAudience({ ...audience, goals: goals.slice(-3) })}
              />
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
            <StepTitle title="How should your brand sound?" description="The AI studio uses this as context for every suggestion." />
            <Field label="Tone of voice">
              <ChoiceChips options={TONES.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))} value={[voice.tone]} onChange={(v) => setVoice({ ...voice, tone: v[0] ?? "friendly" })} />
            </Field>
            <Field label="Languages" error={save.fieldErrors.languages}>
              <ChoiceChips multiple options={LANGUAGES.map((l) => ({ value: l, label: l }))} value={voice.languages} onChange={(languages) => setVoice({ ...voice, languages })} />
            </Field>
            <Field label="Products or services" htmlFor="ps" hint="Press Enter after each one.">
              <TagInput id="ps" value={voice.productsServices} onChange={(productsServices) => setVoice({ ...voice, productsServices })} placeholder="e.g. Teeth whitening" />
            </Field>
            <Field label="Preferred calls to action" htmlFor="cta" optional>
              <TagInput id="cta" value={voice.ctaPreferences} onChange={(ctaPreferences) => setVoice({ ...voice, ctaPreferences })} placeholder="e.g. Book a free consultation" />
            </Field>
            <Field label="Words or topics to avoid" htmlFor="avoid" optional tip="The AI won't use these, and drafts containing them are flagged for review.">
              <TagInput id="avoid" value={voice.avoidTerms} onChange={(avoidTerms) => setVoice({ ...voice, avoidTerms })} placeholder="e.g. cheap, guaranteed" />
            </Field>
            <StepNav onBack={() => setStep(1)} pending={save.pending} onSkip={() => setStep(3)} />
          </form>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <StepTitle title="Connect a social account" description="Connecting lets us import your analytics and run an audit. We use official platform sign-in — we never see your password." />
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
              <Button variant="ghost" onClick={() => setStep(2)}>
                <ArrowLeft /> Back
              </Button>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="secondary" loading={finish.pending} onClick={() => done("/app")}>
                  Skip for now
                </Button>
                <Button loading={finish.pending} onClick={() => done("/app/accounts")}>
                  <Plug /> Connect accounts
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function StepTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-1">
      <h2 className="text-lg font-semibold">{title}</h2>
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
