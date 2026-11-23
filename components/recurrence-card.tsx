"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Repeat2 } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { RECURRENCES } from "@/lib/recurrence";
import { setRecurrence } from "@/app/app/content/actions";

/** `until` is the end date as picked ("YYYY-MM-DD"): a date, not a moment, so it never shifts with a zone. */
export type RecurrenceInfo = { recurrence: string | null; until: string | null; sourceId: string | null; hasDate: boolean; summary: string | null };

/** Studio card to make a post repeat weekly or monthly. Copies are drafts for review, never auto-published. */
export function RecurrenceCard({ itemId, info, readOnly }: { itemId: string; info: RecurrenceInfo; readOnly: boolean }) {
  const router = useRouter();
  const [rule, setRule] = React.useState(info.recurrence ?? "");
  const [until, setUntil] = React.useState(info.until ?? "");
  const { run, pending } = useAction(setRecurrence, { onSuccess: () => router.refresh() });
  const changed = rule !== (info.recurrence ?? "") || until !== (info.until ?? "");

  if (info.sourceId) {
    return (
      <Card>
        <CardHeader title="Repeat" />
        <CardBody className="flex items-start gap-2 text-sm text-fg-2">
          <Repeat2 className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>
            This draft is a copy of a recurring post. Review it and schedule it when it&apos;s ready.{" "}
            <Link href={`/app/studio/${info.sourceId}`} className="font-medium text-primary hover:underline">
              Open the original
            </Link>
          </p>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        title="Repeat"
        description={info.summary ?? "Post this again on a regular schedule."}
        tip="Upcoming copies are added to your calendar as drafts 14 days ahead, and you get a notification for each one. Nothing is published until you schedule it."
      />
      <CardBody className="space-y-3">
        {!info.hasDate ? (
          <p className="text-[13px] text-muted">Pick a date for this post (schedule it or set a planned date in the calendar), then you can make it repeat.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Repeats" htmlFor="rec-rule">
                <Select id="rec-rule" value={rule} disabled={readOnly || pending} onChange={(e) => setRule(e.target.value)}>
                  <option value="">Doesn&apos;t repeat</option>
                  {RECURRENCES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {rule && (
                <Field label="Until" htmlFor="rec-until" optional>
                  <Input id="rec-until" type="date" value={until} disabled={readOnly || pending} onChange={(e) => setUntil(e.target.value)} />
                </Field>
              )}
            </div>
            {!readOnly && (
              <Button
                variant="secondary"
                size="sm"
                loading={pending}
                disabled={!changed}
                onClick={() => run({ id: itemId, recurrence: (rule || null) as "weekly" | "monthly" | null, until: rule && until ? until : null })}
              >
                Save repeat
              </Button>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
