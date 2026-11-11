import { requireWorkspace } from "@/lib/workspace";
import { loadMakerOptions } from "../load";
import { Maker } from "../maker";

export const metadata = { title: "Design a photo" };

export default async function PhotoMakerPage({ searchParams }: { searchParams: Promise<{ post?: string; type?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const options = await loadMakerOptions(ctx, sp.post);
  const shape = sp.type === "carousel" || sp.type === "story" ? sp.type : "post";
  return <Maker kind="photo" options={options} initialShape={shape} />;
}
