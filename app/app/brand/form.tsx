"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ChoiceChips, TagInput } from "@/components/tag-input";
import { useAction } from "@/components/use-action";
import { BUSINESS_CATEGORIES, GOALS, LANGUAGES, TONES } from "@/lib/content";
import type { BrandInput } from "@/lib/validation";
import { saveBrandProfile } from "./actions";

export function BrandForm({ initial, readOnly }: { initial: BrandInput; readOnly: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState(initial);
  const [dirty, setDirty] = React.useState(false);
  const { run, pending, fieldErrors } = useAction(saveBrandProfile, { onSuccess: () => { setDirty(false); router.refresh(); } });
  const set = <K extends keyof BrandInput>(k: K, value: BrandInput[K]) => {
    setV((s) => ({ ...s, [k]: value }));
    setDirty(true);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(v);
      }}
      className="space-y-6 pb-20"
    >
      <fieldset disabled={readOnly} className="space-y-6">
        <Card>
          <CardHeader title="Business" description="Who you are and where to find you." />
          <CardBody className="grid gap-5 sm:grid-cols-2">
            <Field label="Business name" htmlFor="bn" error={fieldErrors.businessName}>
              <Input id="bn" value={v.businessName} onChange={(e) => set("businessName", e.target.value)} />
            </Field>
            <Field label="Category" htmlFor="cat">
              <Select id="cat" value={v.category} onChange={(e) => set("category", e.target.value)}>
                <option value="">Choose a category</option>
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field label="Website" htmlFor="web" optional error={fieldErrors.website}>
              <Input id="web" type="url" placeholder="https://" value={v.website} onChange={(e) => set("website", e.target.value)} />
            </Field>
            <Field label="Location" htmlFor="loc" optional>
              <Input id="loc" value={v.location} onChange={(e) => set("location", e.target.value)} />
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Audience & goals" description="Recommendations are prioritised around your goals." />
          <CardBody className="space-y-5">
            <Field label="Target audience" htmlFor="aud" hint="Who they are, what they need, and what makes them choose you.">
              <Textarea id="aud" value={v.audienceDescription} onChange={(e) => set("audienceDescription", e.target.value)} />
            </Field>
            <Field label="Goals" hint="Up to three.">
              <ChoiceChips multiple options={GOALS.map((g) => ({ value: g.value, label: g.label, description: g.description }))} value={v.goals} onChange={(goals) => set("goals", goals.slice(-3))} />
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Voice & language" />
          <CardBody className="space-y-5">
            <Field label="Tone">
              <ChoiceChips options={TONES.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))} value={[v.tone]} onChange={(t) => set("tone", t[0] ?? "friendly")} />
            </Field>
            <Field label="Languages" error={fieldErrors.languages}>
              <ChoiceChips multiple options={LANGUAGES.map((l) => ({ value: l, label: l }))} value={v.languages} onChange={(languages) => set("languages", languages)} />
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Offer" description="Facts the AI is allowed to use. It won't invent anything beyond these." />
          <CardBody className="space-y-5">
            <Field label="Products & services" htmlFor="ps" hint="Press Enter after each item.">
              <TagInput id="ps" value={v.productsServices} onChange={(x) => set("productsServices", x)} />
            </Field>
            <Field label="What makes you different" htmlFor="diff" optional>
              <Textarea id="diff" value={v.differentiators} onChange={(e) => set("differentiators", e.target.value)} placeholder="Only include things you can stand behind." />
            </Field>
            <Field label="Current offers" htmlFor="offers" optional>
              <Textarea id="offers" className="min-h-16" value={v.offers} onChange={(e) => set("offers", e.target.value)} />
            </Field>
            <Field label="Preferred calls to action" htmlFor="cta">
              <TagInput id="cta" value={v.ctaPreferences} onChange={(x) => set("ctaPreferences", x)} placeholder="e.g. Book a free consultation" />
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Guardrails" description="Applied to AI output and checked on every draft." />
          <CardBody className="space-y-5">
            <Field label="Words or topics to avoid" htmlFor="avoid" tip="Drafts that contain these are flagged for review.">
              <TagInput id="avoid" value={v.avoidTerms} onChange={(x) => set("avoidTerms", x)} />
            </Field>
            <Field label="Compliance notes & disclaimers" htmlFor="comp" optional hint="e.g. “Results vary. Consult a doctor before starting treatment.”">
              <Textarea id="comp" className="min-h-16" value={v.complianceNotes} onChange={(e) => set("complianceNotes", e.target.value)} />
            </Field>
            <Field label="Brand colours" optional>
              <div className="flex flex-wrap items-center gap-2">
                {v.brandColors.map((c, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface py-1 pr-1.5 pl-1 text-xs">
                    <input
                      type="color"
                      aria-label={`Brand colour ${i + 1}`}
                      value={c}
                      onChange={(e) => set("brandColors", v.brandColors.map((x, j) => (j === i ? e.target.value : x)))}
                      className="size-6 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="font-mono uppercase">{c}</span>
                    <button type="button" aria-label="Remove colour" onClick={() => set("brandColors", v.brandColors.filter((_, j) => j !== i))} className="text-faint hover:text-fg">
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {v.brandColors.length < 6 && (
                  <Button size="sm" variant="secondary" onClick={() => set("brandColors", [...v.brandColors, "#4f46e5"])}>
                    <Plus /> Add colour
                  </Button>
                )}
              </div>
            </Field>
          </CardBody>
        </Card>
      </fieldset>

      {!readOnly && (
        <div className="sticky bottom-4 z-10 flex justify-end">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-surface/95 px-4 py-2.5 shadow-[var(--shadow-pop)] backdrop-blur">
            <span className="text-xs text-muted">{dirty ? "Unsaved changes" : "All changes saved"}</span>
            <Button type="submit" loading={pending} disabled={!dirty}>
              Save profile
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
