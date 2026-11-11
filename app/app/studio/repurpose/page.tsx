import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { aiLimit, getEntitlements, usageThisMonth } from "@/lib/billing/entitlements";
import { PageHeader } from "@/components/ui/misc";
import { RepurposeForm } from "./client";

export const metadata = { title: "Turn into posts" };

export default async function RepurposePage() {
  const ctx = await requireWorkspace("content.create");
  const ws = ctx.workspace.id;
  const [accounts, pillars, campaigns, brand, ent, used] = await Promise.all([
    db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: { not: "disconnected" } }, orderBy: { createdAt: "asc" } }),
    db.contentPillar.findMany({ where: { workspaceId: ws, active: true }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    db.campaign.findMany({ where: { workspaceId: ws, status: { in: ["planned", "active"] } }, orderBy: { createdAt: "desc" }, select: { id: true, name: true } }),
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    getEntitlements(ws),
    usageThisMonth(ws, "ai_generation"),
  ]);
  const languages = stringList(brand?.languages);
  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/app/create" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            <ArrowLeft className="size-3.5" /> Create
          </Link>
        }
        title="Turn something into posts"
        description="Paste a blog post, video script or newsletter. Get a draft for each platform you choose, written for that platform. Only facts from your text and brand profile are used."
      />
      <RepurposeForm
        accounts={accounts.map((a) => ({ id: a.id, platform: a.platform, name: a.displayName, isDemo: a.isDemo }))}
        pillars={pillars}
        campaigns={campaigns}
        defaults={{ tone: brand?.tone ?? "friendly", language: languages[0] ?? "English" }}
        ai={{ used, limit: aiLimit(ent.plan) }}
      />
    </>
  );
}
