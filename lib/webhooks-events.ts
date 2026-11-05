/** Webhook event names and labels (no Node imports, so client components can use them too). */
export const WEBHOOK_EVENTS = [
  { value: "lead.created", label: "Lead created" },
  { value: "lead.updated", label: "Lead updated (details or status)" },
  { value: "lead.deleted", label: "Lead deleted" },
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]["value"];
