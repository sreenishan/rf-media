"use client";

import * as React from "react";
import { Check, Eye, MessageSquareWarning } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import { approveContent, rejectContent } from "../content/actions";

export function ApprovalActions({ id }: { id: string }) {
  const [open, setOpen] = React.useState(false);
  const approve = useAction(approveContent);
  const reject = useAction(rejectContent, { onSuccess: () => setOpen(false) });
  return (
    // Stacked full-width on phones: big, easy thumb targets that never overflow narrow screens.
    <div className="flex flex-col gap-2">
      <Button loading={approve.pending} onClick={() => approve.run({ id, note: "" })}>
        <Check /> Approve
      </Button>
      <Button variant="secondary" disabled={approve.pending} onClick={() => setOpen(true)}>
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
            <Field label="What should change?" htmlFor={`r-${id}`} hint="Be specific: the author sees this note on the post." error={reject.fieldErrors.reason}>
              <Textarea id={`r-${id}`} name="reason" placeholder="e.g. Shorten the opening line and add this week's price" required autoFocus />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={reject.pending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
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

/** Caption preview that clamps long copy and offers an inline expand, so approvers can read the whole post. */
export function CaptionPreview({ text, href }: { text: string; href: string }) {
  const [open, setOpen] = React.useState(false);
  const [clamped, setClamped] = React.useState(false);
  const ref = React.useRef<HTMLParagraphElement>(null);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, text]);

  return (
    <div className="mt-3">
      {/* Padding lives on the wrapper so no partial line shows below the clamp. */}
      <div className="rounded-lg bg-subtle px-3 py-2.5">
        <p ref={ref} className={cn("text-[13px] leading-relaxed whitespace-pre-line", text ? "text-fg-2" : "text-muted", !open && "line-clamp-6")}>
          {text || "No caption yet."}
        </p>
      </div>
      <div className="mt-1.5 flex min-h-8 items-center gap-3">
        {(clamped || open) && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="rounded-sm text-xs font-medium text-primary underline-offset-4 hover:underline">
            {open ? "Show less" : "Show full caption"}
          </button>
        )}
        <ButtonLink href={href} variant="ghost" size="sm" className="ml-auto -mr-2">
          <Eye /> Open post
        </ButtonLink>
      </div>
    </div>
  );
}
