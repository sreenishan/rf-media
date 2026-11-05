import { requireWorkspace } from "@/lib/workspace";
import { aiLimit, getEntitlements, usageThisMonth } from "@/lib/billing/entitlements";
import { PageHeader } from "@/components/ui/misc";
import { AssistantChat } from "./chat";

export const metadata = { title: "AI assistant" };

export default async function AssistantPage() {
  const ctx = await requireWorkspace();
  const [ent, used] = await Promise.all([getEntitlements(ctx.workspace.id), usageThisMonth(ctx.workspace.id, "ai_generation")]);
  return (
    <>
      <PageHeader
        title="AI assistant"
        description="Ask questions about this workspace. Answers come only from your own data, and every answer links to where its numbers come from."
      />
      <AssistantChat ai={{ used, limit: aiLimit(ent.plan) }} />
    </>
  );
}
