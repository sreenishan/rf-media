import type { BadgeTone } from "@/components/ui/badge";

export const CONTENT_STATUSES = [
  "idea",
  "draft",
  "review",
  "approved",
  "scheduled",
  "publishing",
  "published",
  "failed",
  "cancelled",
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const STATUS_META: Record<ContentStatus, { label: string; tone: BadgeTone; color: string; description: string }> = {
  idea: { label: "Idea", tone: "neutral", color: "#a1a1aa", description: "A planned topic, not yet written." },
  draft: { label: "Draft", tone: "neutral", color: "#71717a", description: "Being written or edited." },
  review: { label: "In review", tone: "warning", color: "#d97706", description: "Waiting for approval." },
  approved: { label: "Approved", tone: "info", color: "#0284c7", description: "Approved and ready to schedule." },
  scheduled: { label: "Scheduled", tone: "primary", color: "#4f46e5", description: "Queued for publishing at the set time." },
  publishing: { label: "Publishing", tone: "primary", color: "#6366f1", description: "Being sent to the platform." },
  published: { label: "Published", tone: "success", color: "#16a34a", description: "Confirmed by the platform." },
  failed: { label: "Failed", tone: "danger", color: "#dc2626", description: "The platform did not confirm publication." },
  cancelled: { label: "Cancelled", tone: "neutral", color: "#a1a1aa", description: "Removed from the schedule." },
};

export function statusMeta(status: string) {
  return STATUS_META[(CONTENT_STATUSES as readonly string[]).includes(status) ? (status as ContentStatus) : "draft"];
}

export const GOALS = [
  { value: "awareness", label: "Awareness", description: "Reach new people" },
  { value: "engagement", label: "Engagement", description: "Start conversations" },
  { value: "followers", label: "Followers", description: "Grow your audience" },
  { value: "leads", label: "Leads", description: "Get enquiries" },
  { value: "sales", label: "Sales", description: "Drive purchases" },
  { value: "retention", label: "Retention", description: "Keep customers coming back" },
] as const;

export const TONES = ["friendly", "professional", "playful", "inspiring", "educational", "bold", "calm"] as const;
export const LANGUAGES = ["English", "Hindi", "Hinglish", "Tamil", "Telugu", "Kannada", "Malayalam", "Marathi", "Bengali", "Gujarati"] as const;

export const BUSINESS_CATEGORIES = [
  "Clinic / healthcare",
  "Salon / beauty",
  "Restaurant / café",
  "Gym / fitness",
  "Retail / e-commerce",
  "Education / coaching",
  "Real estate",
  "Professional services",
  "Creator / personal brand",
  "Agency / freelancer",
  "Startup / SaaS",
  "Other",
] as const;

/** Status transitions allowed from the UI. Publishing/published/failed are set by the job runner. */
export const EDITABLE_STATUSES: ContentStatus[] = ["idea", "draft", "review", "approved", "scheduled", "failed", "cancelled"];
