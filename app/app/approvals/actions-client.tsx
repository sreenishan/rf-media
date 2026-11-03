"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, MessageSquareWarning } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { approveContent, rejectContent } from "../content/actions";

export function ApprovalActions({ id }: { id: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const approve = useAction(approveContent, { onSuccess: () => router.refresh() });
  const reject = useAction(rejectContent, { onSuccess: () => { setOpen(false); router.refresh(); } });
  return (
    <div className="flex gap-2 sm:flex-col">
      <Button loading={approve.pending} onClick={() => approve.run({ id, note: "" })}>
        <Check /> Approve
      </Button>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <MessageSquareWarning /> Request changes
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Request changes" description="The author gets your note and the post returns to draft.">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              reject.run({ id, reason: String(new FormData(e.currentTarget).get("reason")) });
            }}
          >
            <Field label="What should change?" htmlFor={`r-${id}`} error={reject.fieldErrors.reason}>
              <Textarea id={`r-${id}`} name="reason" required autoFocus />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={reject.pending}>
                Send back
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
