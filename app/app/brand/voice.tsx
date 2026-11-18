"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { MAX_VOICE_EXAMPLES, MIN_VOICE_EXAMPLES } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { saveVoiceExamples } from "./actions";

type Candidate = { text: string; date: string; platform: string };

/** Pick 3–10 of the brand's own captions for the AI to imitate (style only). */
export function VoiceExamples({ initial, candidates, readOnly }: { initial: string[]; candidates: Candidate[]; readOnly: boolean }) {
  const router = useRouter();
  const [chosen, setChosen] = React.useState<string[]>(initial);
  const [paste, setPaste] = React.useState("");
  const [showAll, setShowAll] = React.useState(false);
  const { run, pending, error } = useAction(saveVoiceExamples, { onSuccess: () => router.refresh() });
  const full = chosen.length >= MAX_VOICE_EXAMPLES;
  const dirty = JSON.stringify(chosen) !== JSON.stringify(initial);
  const available = candidates.filter((c) => !chosen.includes(c.text));
  const shown = showAll ? available : available.slice(0, 6);
  const add = (t: string) => setChosen((s) => (s.includes(t) || s.length >= MAX_VOICE_EXAMPLES ? s : [...s, t]));

  return (
    <Card className="mt-6">
      <CardHeader
        title="Brand voice examples"
        description={`Pick ${MIN_VOICE_EXAMPLES}–${MAX_VOICE_EXAMPLES} captions that sound like you. The AI copies their style (length, tone, emoji, how posts open and close) but never their facts, prices or offers.`}
      />
      <CardBody className="space-y-5">
        <div>
          <p className="mb-2 text-xs font-medium text-muted">
            Your examples · {chosen.length}/{MAX_VOICE_EXAMPLES}
            {chosen.length > 0 && chosen.length < MIN_VOICE_EXAMPLES && ` · add ${MIN_VOICE_EXAMPLES - chosen.length} more for a reliable style`}
          </p>
          {chosen.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted">No examples yet. Drafts follow your tone setting above.</p>
          ) : (
            <ul className="space-y-2">
              {chosen.map((t, i) => (
                <li key={t} className="flex items-start gap-2 rounded-2xl border border-border bg-subtle/50 p-3 text-[13px]">
                  <span className="mt-0.5 text-xs font-medium text-muted tabular">{i + 1}</span>
                  <p className="min-w-0 flex-1 whitespace-pre-line text-fg-2">{t}</p>
                  {!readOnly && (
                    <button type="button" aria-label={`Remove example ${i + 1}`} className="rounded p-1 text-muted hover:bg-hover hover:text-fg" onClick={() => setChosen((s) => s.filter((x) => x !== t))}>
                      <X className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {!readOnly && (
          <>
            {available.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-medium text-muted">Add from your recent posts</p>
                <ul className="space-y-1.5">
                  {shown.map((c) => (
                    <li key={c.text}>
                      <button
                        type="button"
                        disabled={full}
                        onClick={() => add(c.text)}
                        className={cn("flex w-full items-start gap-2.5 rounded-2xl border border-border p-2.5 text-left text-[13px] transition-colors hover:border-primary/40 hover:bg-subtle", full && "cursor-not-allowed opacity-50")}
                      >
                        <PlatformIcon platform={c.platform} size="sm" />
                        <span className="line-clamp-2 min-w-0 flex-1 text-fg-2">{c.text}</span>
                        <Plus className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Add" />
                      </button>
                    </li>
                  ))}
                </ul>
                {available.length > 6 && (
                  <button type="button" className="mt-2 text-xs font-medium text-primary hover:underline" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? "Show fewer" : `Show all ${available.length}`}
                  </button>
                )}
              </div>
            )}

            <div>
              <p className="mb-2 text-xs font-medium text-muted">Or paste a caption</p>
              <Textarea value={paste} onChange={(e) => setPaste(e.target.value.slice(0, 1000))} placeholder="Paste a post you wrote that sounds like your brand…" className="min-h-20" disabled={full} />
              <Button
                variant="secondary"
                size="sm"
                className="mt-2"
                disabled={full || paste.trim().length < 20}
                onClick={() => {
                  add(paste.trim());
                  setPaste("");
                }}
              >
                <Plus /> Add example
              </Button>
            </div>

            <div className="flex items-center justify-end gap-3">
              {error && <p className="text-xs text-danger">{error}</p>}
              <Button loading={pending} disabled={!dirty} onClick={() => run({ examples: chosen })}>
                Save examples
              </Button>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
