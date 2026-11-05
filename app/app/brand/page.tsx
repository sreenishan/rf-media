import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { PageHeader } from "@/components/ui/misc";
import { BrandForm } from "./form";
import { VoiceExamples } from "./voice";
import { voiceCandidates } from "@/lib/voice";

export const metadata = { title: "Brand profile" };

export default async function BrandPage() {
  const ctx = await requireWorkspace();
  const ws = ctx.workspace.id;
  const [b, published, imported] = await Promise.all([
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    // Posts written in RF Media, and posts imported from connected accounts.
    db.contentItem.findMany({
      where: { workspaceId: ws, status: "published" },
      orderBy: { publishedAt: "desc" },
      take: 40,
      select: { hook: true, caption: true, publishedAt: true, updatedAt: true, socialAccount: { select: { platform: true } } },
    }),
    db.platformPost.findMany({ where: { workspaceId: ws }, orderBy: { publishedAt: "desc" }, take: 60, select: { caption: true, publishedAt: true, socialAccount: { select: { platform: true } } } }),
  ]);
  const chosen = stringList(b?.voiceExamples);
  const candidates = voiceCandidates(
    [
      ...published.map((p) => ({ caption: [p.hook, p.caption].filter(Boolean).join("\n\n"), date: p.publishedAt ?? p.updatedAt, platform: p.socialAccount?.platform ?? "instagram" })),
      ...imported.map((p) => ({ caption: p.caption, date: p.publishedAt, platform: p.socialAccount.platform })),
    ],
    chosen,
  ).map((c) => ({ ...c, date: c.date.toISOString() }));
  return (
    <>
      <PageHeader
        title="Brand profile"
        description="This is the context the AI uses for every suggestion and the basis of your audit. Specific answers produce much better drafts."
      />
      <BrandForm
        readOnly={!ctx.can("brand.edit")}
        initial={{
          businessName: b?.businessName ?? ctx.workspace.name,
          category: b?.category ?? "",
          website: b?.website ?? "",
          location: b?.location ?? "",
          audienceDescription: b?.audienceDescription ?? "",
          goals: stringList(b?.goals),
          tone: b?.tone ?? "friendly",
          languages: stringList(b?.languages).length ? stringList(b?.languages) : ["English"],
          productsServices: stringList(b?.productsServices),
          differentiators: b?.differentiators ?? "",
          offers: b?.offers ?? "",
          ctaPreferences: stringList(b?.ctaPreferences),
          avoidTerms: stringList(b?.avoidTerms),
          complianceNotes: b?.complianceNotes ?? "",
          brandColors: stringList(b?.brandColors),
        }}
      />
      <VoiceExamples initial={chosen} candidates={candidates} readOnly={!ctx.can("brand.edit")} />
    </>
  );
}
