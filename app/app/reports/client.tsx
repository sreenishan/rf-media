"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Printer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/tabs";
import { useAction } from "@/components/use-action";
import { createReport, deleteReport } from "./actions";

/** Default title that names the selected period, e.g. "Performance report — 4 Oct – 3 Nov 2026". */
function suggestedTitle(days: number, timeZone?: string) {
  const end = new Date();
  // Same rule as the server's rangeFromParam: today and the days before it, so N days start N − 1 days back.
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  const year = (d: Date) => new Intl.DateTimeFormat("en-IN", { year: "numeric", timeZone }).format(d);
  const fmt = (d: Date, withYear: boolean) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", ...(withYear && { year: "numeric" }), timeZone }).format(d);
  return `Performance report — ${fmt(start, year(start) !== year(end))} – ${fmt(end, true)}`;
}

export function NewReport({ timeZone }: { timeZone?: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [days, setDays] = React.useState<"7" | "30" | "90">("30");
  // null until the user types, so the suggested title keeps following the selected period.
  const [title, setTitle] = React.useState<string | null>(null);
  const create = useAction(createReport, { onSuccess: (r) => router.push(`/app/reports/${(r.data as { id: string }).id}`) });
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus /> New report
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Create a report" description="Numbers are captured now and won't change later.">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              create.run({ title: String(f.get("title")), days, notes: String(f.get("notes") ?? "") });
            }}
          >
            <Field label="Title" htmlFor="rtitle" error={create.fieldErrors.title}>
              <Input id="rtitle" name="title" value={title ?? suggestedTitle(Number(days), timeZone)} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label="Period">
              <Segmented label="Report period" value={days} onChange={setDays} options={[{ value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }]} />
            </Field>
            <Field label="Summary notes" htmlFor="rnotes" optional hint="Add context for readers, e.g. a campaign that ran or a holiday.">
              <Textarea id="rnotes" name="notes" className="min-h-20" />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={create.pending}>
                Create report
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ReportRowActions({ id }: { id: string }) {
  const del = useAction(deleteReport);
  return (
    <ConfirmDialog
      trigger={
        <Button size="icon-sm" variant="ghost" aria-label="Delete report" className="text-muted hover:bg-danger-soft hover:text-danger">
          <Trash2 />
        </Button>
      }
      title="Delete this report?"
      description="The snapshot is removed. Your underlying analytics are not affected."
      confirmLabel="Delete"
      onConfirm={() => del.run({ id })}
    />
  );
}

export function PrintButton() {
  return (
    <Button onClick={() => window.print()}>
      <Printer /> Print / Save as PDF
    </Button>
  );
}
