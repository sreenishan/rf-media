import Link from "next/link";
import { ArrowRight, CalendarRange, FileText, Lightbulb, Repeat2, UploadCloud, type LucideIcon } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { relativeTime } from "@/lib/utils";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/misc";
import { MediaThumb } from "@/components/media";
import { CreateCards } from "@/components/create-options";

export const metadata = { title: "Create" };

const MORE: { href: string; title: string; text: string; icon: LucideIcon }[] = [
  { href: "/app/studio/plan", title: "Plan many posts", text: "AI drafts a week or a month of posts at once", icon: CalendarRange },
  { href: "/app/studio/repurpose", title: "Turn something into posts", text: "Paste a blog post, article or notes", icon: Repeat2 },
  { href: "/app/strategy", title: "Get ideas", text: "Your themes and what to post this week", icon: Lightbulb },
  { href: "/app/media", title: "Use your own photos", text: "Upload photos and videos to your library", icon: UploadCloud },
];

export default async function CreatePage() {
  const ctx = await requireWorkspace();
  const ws = ctx.workspace.id;
  const drafts = await db.contentItem.findMany({
    where: { workspaceId: ws, status: { in: ["draft", "idea"] } },
    select: { id: true, title: true, hook: true, format: true, status: true, mediaAssetIds: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
    take: 4,
  });
  const firstMedia = drafts.map((d) => stringList(d.mediaAssetIds)[0]).filter((id): id is string => !!id);
  const media = firstMedia.length
    ? await db.mediaAsset.findMany({ where: { workspaceId: ws, id: { in: firstMedia } }, select: { id: true, mimeType: true, fileName: true } })
    : [];
  const mediaById = new Map(media.map((m) => [m.id, m]));

  return (
    <>
      <PageHeader title="Create" description="What would you like to make? Pick one to start. Everything stays a draft until you schedule it." />

      {!ctx.can("content.create") && (
        <Notice tone="info" title="You can look around, but your role can't save posts.">
          Ask a workspace admin if you need to create posts.
        </Notice>
      )}

      <CreateCards />

      <section aria-labelledby="more-ways" className="mt-8">
        <h2 id="more-ways" className="mb-3 text-[15px] font-semibold text-fg">
          More ways to create
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {MORE.map((m) => (
            <li key={m.href}>
              <Link
                href={m.href}
                className="group flex h-full items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 transition-colors hover:border-border-strong hover:bg-subtle focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-muted group-hover:text-primary">
                  <m.icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg">{m.title}</span>
                  <span className="block text-xs text-muted">{m.text}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {drafts.length > 0 && (
        <Card className="mt-8">
          <CardHeader
            title="Pick up where you left off"
            description="Your latest drafts and ideas"
            action={
              <Link href="/app/calendar?view=list" className="inline-flex items-center gap-1 rounded-sm text-[13px] font-medium text-primary hover:underline">
                All posts <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
          <CardBody>
            <ul className="divide-y divide-border">
              {drafts.map((d) => {
                const m = mediaById.get(stringList(d.mediaAssetIds)[0] ?? "");
                return (
                  <li key={d.id}>
                    <Link href={`/app/studio/${d.id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-subtle">
                      {m ? (
                        <MediaThumb asset={m} className="size-11 shrink-0 rounded-md" />
                      ) : (
                        <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-subtle text-faint">
                          <FileText className="size-4" aria-hidden />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">{d.title || d.hook || "Untitled post"}</span>
                        <span className="block text-xs text-muted">
                          {d.status === "idea" ? "Idea" : "Draft"} · {FORMAT_LABELS[d.format as Format] ?? d.format} · edited {relativeTime(d.updatedAt)}
                        </span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-faint" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      )}
    </>
  );
}
