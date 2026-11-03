"use client";

import * as React from "react";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/misc";
import { useAction } from "@/components/use-action";
import { submitContact } from "./actions";

export function ContactForm() {
  const [sent, setSent] = React.useState(false);
  // Errors stay inline (not a toast) so the fallback email in the message doesn't disappear.
  const { run, pending, fieldErrors, error } = useAction(submitContact, { onSuccess: () => setSent(true), toastError: false });

  if (sent) {
    return (
      <div className="flex flex-col items-center py-10 text-center">
        <div className="flex size-11 items-center justify-center rounded-xl bg-success-soft text-success">
          <CheckCircle2 className="size-5" />
        </div>
        <h2 className="mt-4 text-lg font-semibold">Message sent</h2>
        <p className="mt-1 max-w-sm text-sm text-muted">Thanks for getting in touch. We usually reply within one business day.</p>
        <Button variant="secondary" className="mt-6" onClick={() => setSent(false)}>
          Send another message
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run({
          name: f.get("name"),
          email: f.get("email"),
          topic: f.get("topic"),
          message: f.get("message"),
          company: f.get("company") ?? "",
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="name" error={fieldErrors.name}>
          <Input id="name" name="name" autoComplete="name" required aria-invalid={!!fieldErrors.name} />
        </Field>
        <Field label="Email" htmlFor="email" error={fieldErrors.email}>
          <Input id="email" name="email" type="email" autoComplete="email" required aria-invalid={!!fieldErrors.email} />
        </Field>
      </div>
      <Field label="Topic" htmlFor="topic">
        <Select id="topic" name="topic" defaultValue="sales">
          <option value="sales">Sales & demos</option>
          <option value="support">Product support</option>
          <option value="billing">Billing</option>
          <option value="privacy">Privacy & data requests</option>
          <option value="other">Something else</option>
        </Select>
      </Field>
      <Field label="Message" htmlFor="message" hint="At least 10 characters." error={fieldErrors.message}>
        <Textarea id="message" name="message" rows={6} required aria-invalid={!!fieldErrors.message} placeholder="How can we help?" />
      </Field>
      <input type="text" name="company" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      {error && (
        <Notice tone="danger" icon={CircleAlert} role="alert" className="mb-0">
          {error}
        </Notice>
      )}
      <Button type="submit" size="lg" className="w-full sm:w-auto" loading={pending}>
        Send message
      </Button>
    </form>
  );
}
