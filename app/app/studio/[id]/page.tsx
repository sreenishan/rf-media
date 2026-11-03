import { notFound } from "next/navigation";
import { requireWorkspace } from "@/lib/workspace";
import { Studio } from "../studio";
import { loadStudioItem, loadStudioOptions } from "../load";

export const metadata = { title: "Edit post" };

export default async function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [options, item] = await Promise.all([loadStudioOptions(ctx), loadStudioItem(ctx, id)]);
  if (!item) notFound();
  return <Studio key={item.id + item.status + item.versions.length} options={options} item={item} />;
}
