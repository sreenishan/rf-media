import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { PageHeader } from "@/components/ui/misc";
import { BrandForm } from "./form";

export const metadata = { title: "Brand profile" };

export default async function BrandPage() {
  const ctx = await requireWorkspace();
  const b = await db.brandProfile.findUnique({ where: { workspaceId: ctx.workspace.id } });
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
    </>
  );
}
