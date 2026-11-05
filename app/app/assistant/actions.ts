"use server";

import { z } from "zod";
import { workspaceAction } from "@/lib/action";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { gatherFacts } from "@/lib/assistant-facts";
import { askAssistant } from "@/lib/ai/assistant-call";
import { MAX_HISTORY, MAX_QUESTION, renderFacts, resolveSources, unsupportedNumbers } from "@/lib/assistant";

// Module-level schema (see the note in settings/actions.ts about inline functions in "use server" files).
const askSchema = z.object({
  question: z.string().trim().min(2, "Ask a question").max(MAX_QUESTION, `Keep questions under ${MAX_QUESTION} characters`),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) }))
    .max(20)
    .default([]),
});

export type AssistantReply = {
  answer: string;
  sources: { id: string; title: string; href: string }[];
  answeredFromData: boolean;
  /** Numbers in the answer we couldn't find in the workspace data. */
  unverified: string[];
};

/** Answers a question from this workspace's own data. Each question uses one AI generation. */
export const askQuestion = workspaceAction("view", askSchema, async ({ question, history }, ctx) => {
  await assertCan(ctx.workspace.id, { meter: "ai_generation" });
  const facts = await gatherFacts(ctx);
  const { answer, provider, model } = await askAssistant(question, history.slice(-MAX_HISTORY), facts);
  await recordUsage(ctx.workspace.id, ctx.user.id, "ai_generation", { provider, model, assistant: true });
  const reply: AssistantReply = {
    answer: answer.answer.trim(),
    sources: resolveSources(answer.sources, facts),
    answeredFromData: answer.answered_from_data,
    unverified: unsupportedNumbers(answer.answer, renderFacts(facts), question),
  };
  return { ok: true, data: reply };
});
