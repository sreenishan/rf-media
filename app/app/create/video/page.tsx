import { requireWorkspace } from "@/lib/workspace";
import { loadMakerOptions } from "../load";
import { Maker } from "../maker";

export const metadata = { title: "Make a video" };

export default async function VideoMakerPage({ searchParams }: { searchParams: Promise<{ post?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const options = await loadMakerOptions(ctx, sp.post);
  return <Maker kind="video" options={options} />;
}
