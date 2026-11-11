import { notFound } from "next/navigation";
import { requireWorkspace } from "@/lib/workspace";
import { Studio, type StudioAdded } from "../studio";
import { loadStudioItem, loadStudioOptions } from "../load";

export const metadata = { title: "Edit post" };

const UUID = /^[0-9a-f-]{36}$/i;

/** A design from the Photo or Video maker, passed in the address after "Add to my post". */
function addedFrom(sp: { addMedia?: string; made?: string; format?: string; replace?: string; alt?: string }): StudioAdded | undefined {
  const ids = (sp.addMedia ?? "").split(",").filter((id) => UUID.test(id)).slice(0, 10);
  if (!ids.length) return undefined;
  return {
    ids,
    made: sp.made === "video" ? "video" : "photo",
    format: (sp.format ?? "").slice(0, 20),
    replace: sp.replace === "1",
    alt: (sp.alt ?? "").slice(0, 1500),
  };
}

export default async function EditPostPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ addMedia?: string; made?: string; format?: string; replace?: string; alt?: string }>;
}) {
  const ctx = await requireWorkspace();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [options, item, sp] = await Promise.all([loadStudioOptions(ctx), loadStudioItem(ctx, id), searchParams]);
  if (!item) notFound();
  return <Studio key={item.id + item.status + item.versions.length} options={options} item={item} added={addedFrom(sp)} />;
}
