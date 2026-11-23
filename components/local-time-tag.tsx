import { Globe } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A post's own local time and place ("9:00 am London") on a page that shows the workspace's clock, from
 * localTimeTag(). Renders nothing when the tag is null (the post's zone shows the same time). It takes the
 * text rather than working it out, so a client component can render a tag computed on the server.
 */
export function LocalTimeTag({ tag, className }: { tag: string | null; className?: string }) {
  if (!tag) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap", className)} title="The post's local time in its account's time zone">
      <Globe className="size-3 shrink-0" aria-hidden />
      <span className="sr-only">Local time for its account: </span>
      {tag}
    </span>
  );
}
