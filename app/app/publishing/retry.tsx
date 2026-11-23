"use client";

import * as React from "react";
import { Check, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { markPublished, retryPublish } from "../content/actions";

export function RetryButton({ id }: { id: string }) {
  const retry = useAction(retryPublish);
  return (
    <Button size="sm" variant="secondary" loading={retry.pending} onClick={() => retry.run({ id })}>
      <RefreshCw /> Retry now
    </Button>
  );
}

/** For a failed post that's on the platform after all (LinkedIn may publish a post whose answer was lost). */
export function MarkPublishedButton({ id }: { id: string }) {
  const [open, setOpen] = React.useState(false);
  const mark = useAction(markPublished, { onSuccess: () => setOpen(false) });
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Check /> Mark as published
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Mark as published" description="Confirm the post is on the platform. Add its link so analytics and reports can reference it.">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              mark.run({ id, url: String(new FormData(e.currentTarget).get("url") ?? "") });
            }}
            className="space-y-4"
          >
            <Field label="Post URL" htmlFor={`url-${id}`} optional error={mark.fieldErrors.url}>
              <Input id={`url-${id}`} name="url" type="url" placeholder="https://" />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={mark.pending}>
                Confirm published
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
