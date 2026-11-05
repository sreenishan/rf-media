import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { env } from "@/lib/env";
import { UserError } from "@/lib/action";
import { resolveAiProvider, type AiProvider } from "@/lib/ai/provider";
import { CHAT_ENDPOINTS, buildChatRequest, parseChatResponse } from "@/lib/ai/chat-completions";
import { CHAT_PROVIDERS, isRetryableModelSlip } from "@/lib/ai/generate";
import { ASSISTANT_SYSTEM, answerSchema, buildAssistantPrompt, type AssistantAnswer, type ChatTurn, type FactBlock } from "@/lib/assistant";

let client: Anthropic | null = null;

/** Asks the configured AI provider; returns a structured answer citing fact ids. */
export async function askAssistant(question: string, history: ChatTurn[], facts: FactBlock[]): Promise<{ answer: AssistantAnswer; provider: AiProvider; model: string }> {
  const provider = resolveAiProvider(env);
  const user = buildAssistantPrompt(question, history, facts);

  if (provider === "offline-template") {
    // No AI configured (local development): point to the most relevant facts instead of guessing.
    const results = facts.find((f) => f.title.startsWith("Results, last 30")) ?? facts[0]!;
    return {
      answer: { answer: `The AI assistant isn't set up in this environment, so here are your key facts instead:\n${results.lines.map((l) => `- ${l}`).join("\n")}`, sources: [results.id], answered_from_data: true },
      provider,
      model: "offline",
    };
  }

  if (provider === "anthropic") {
    client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 60_000, maxRetries: 2 });
    try {
      const res = await client.beta.messages.parse({
        model: env.AI_MODEL,
        max_tokens: 2000,
        system: ASSISTANT_SYSTEM,
        output_config: { effort: "low", format: betaZodOutputFormat(answerSchema) },
        messages: [{ role: "user", content: user }],
      });
      if (res.stop_reason === "refusal" || !res.parsed_output) throw new UserError("The assistant couldn't answer that. Try rephrasing.");
      return { answer: res.parsed_output, provider, model: res.model };
    } catch (err) {
      if (err instanceof UserError) throw err;
      if (err instanceof Anthropic.RateLimitError) throw new UserError("The AI service is busy. Please try again in a minute.");
      console.error("[assistant] Anthropic error", err instanceof Error ? err.message : err);
      throw new UserError("The assistant had a problem. Please try again.");
    }
  }

  const cfg = CHAT_PROVIDERS[provider];
  const model = cfg.model();
  const body = JSON.stringify(buildChatRequest(model, ASSISTANT_SYSTEM, user, answerSchema));
  let res: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
    try {
      res = await fetch(CHAT_ENDPOINTS[provider], {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key()}` },
        body,
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      res = null;
      continue;
    }
    if (res.status === 400 && attempt < 2 && isRetryableModelSlip(await res.clone().text().catch(() => ""))) continue;
    if (res.status !== 429 && res.status < 500) break;
  }
  if (!res) throw new UserError("The assistant had a problem. Please try again.");
  if (!res.ok) {
    console.error(`[assistant] ${cfg.name} error`, res.status, (await res.text().catch(() => "")).slice(0, 300));
    throw new UserError(res.status === 429 ? "The AI service is busy. Please try again in a minute." : "The assistant had a problem. Please try again.");
  }
  const outcome = parseChatResponse(await res.json(), answerSchema, model);
  if (!outcome.ok) throw new UserError("The assistant couldn't answer that. Try rephrasing.");
  return { answer: outcome.data, provider, model: outcome.model };
}
