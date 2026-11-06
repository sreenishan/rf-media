"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { workspaceAction } from "@/lib/action";
import { pausePublishing, resumePublishing, setAutomationMode, stopAllScheduled } from "@/lib/automation";

const empty = z.object({});

export const pausePublishingAction = workspaceAction("content.publish", empty, async (_i, ctx) => {
  const r = await pausePublishing(ctx.workspace.id, ctx.user.id);
  revalidatePath("/app", "layout");
  return { ok: true, message: r.alreadyPaused ? "Publishing was already paused." : "Publishing paused. Nothing will be published until you resume." };
});

export const resumePublishingAction = workspaceAction("content.publish", empty, async (_i, ctx) => {
  const r = await resumePublishing(ctx.workspace.id, ctx.user.id);
  revalidatePath("/app", "layout");
  const missed = r.missed ? ` ${r.missed} post${r.missed === 1 ? "" : "s"} missed ${r.missed === 1 ? "its" : "their"} time and ${r.missed === 1 ? "is" : "are"} back in Approved.` : "";
  return { ok: true, message: `Publishing resumed.${missed}` };
});

export const stopAllScheduledAction = workspaceAction("content.publish", empty, async (_i, ctx) => {
  const r = await stopAllScheduled(ctx.workspace.id, ctx.user.id);
  revalidatePath("/app", "layout");
  return { ok: true, message: r.stopped ? `Stopped ${r.stopped} scheduled post${r.stopped === 1 ? "" : "s"}. They're back in Approved.` : "Nothing was scheduled." };
});

const modeSchema = z.object({ mode: z.enum(["approval", "automatic"]), consent: z.boolean().default(false) });

export const setAutomationModeAction = workspaceAction("workspace.manage", modeSchema, async ({ mode, consent }, ctx) => {
  await setAutomationMode(ctx.workspace.id, ctx.user, mode, consent);
  revalidatePath("/app", "layout");
  return { ok: true, message: mode === "automatic" ? "Fully automatic mode is on." : "Approval mode is on. Automation won't schedule anything by itself." };
});
