import { requireWorkspace } from "@/lib/workspace";
import { Studio } from "./studio";
import { loadStudioOptions } from "./load";

export const metadata = { title: "Write a post" };

export default async function NewPostPage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string; pillar?: string; format?: string; goal?: string; account?: string; title?: string }>;
}) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const options = await loadStudioOptions(ctx);
  return (
    <Studio
      options={options}
      item={null}
      prefill={{ topic: sp.topic?.slice(0, 500), pillarId: sp.pillar, format: sp.format, goal: sp.goal, accountId: sp.account, title: sp.title?.slice(0, 200) }}
    />
  );
}
