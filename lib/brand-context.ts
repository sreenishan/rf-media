import "server-only";
import { db } from "@/lib/db";
import { stringList } from "@/lib/json";
import type { BrandContext } from "@/lib/ai/generate";

/** Everything the AI gets about the brand, including the optional voice examples. */
export async function loadBrandContext(workspaceId: string): Promise<BrandContext> {
  const b = await db.brandProfile.findUnique({ where: { workspaceId } });
  return {
    businessName: b?.businessName ?? "",
    category: b?.category ?? "",
    audienceDescription: b?.audienceDescription ?? "",
    location: b?.location ?? "",
    productsServices: stringList(b?.productsServices),
    differentiators: b?.differentiators ?? "",
    offers: b?.offers ?? "",
    ctaPreferences: stringList(b?.ctaPreferences),
    avoidTerms: stringList(b?.avoidTerms),
    complianceNotes: b?.complianceNotes ?? "",
    website: b?.website ?? "",
    voiceExamples: stringList(b?.voiceExamples),
  };
}
