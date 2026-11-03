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

export function NewReport() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [days, setDays] = React.useState<"7" | "30" | "90">("30");
  const create = useAction(createReport, { onSuccess: (r) => router.push(`/app/reports/${(r.data as { id: string }).id}`) });
  const month = new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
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
              <Input id="rtitle" name="title" defaultValue={`Performance report — ${month}`} />
            </Field>
            <Field label="Period">
              <Segmented value={days} onChange={setDays} options={[{ value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }]} />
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
  const router = useRouter();
  const del = useAction(deleteReport, { onSuccess: () => router.refresh() });
  return (
    <ConfirmDialog
      trigger={
        <Button size="icon-sm" variant="ghost" aria-label="Delete report">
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
    <Button variant="secondary" onClick={() => window.print()}>
      <Printer /> Print / Save as PDF
    </Button>
  );
}
