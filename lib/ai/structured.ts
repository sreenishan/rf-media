import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod/v4";
import { env } from "@/lib/env";
import { UserError } from "@/lib/action";
import { resolveAiProvider, type AiProvider } from "@/lib/ai/provider";
import { CHAT_ENDPOINTS, buildChatRequest, parseChatResponse } from "@/lib/ai/chat-completions";
import { AiBusyError, CHAT_PROVIDERS, isRetryableModelSlip } from "@/lib/ai/generate";

let client: Anthropic | null = null;

/**
 * One structured (JSON schema) request to the configured AI provider. Returns null when no provider
 * is configured, so callers can fall back to a non-AI result. Errors become friendly UserErrors;
 * rate limits become AiBusyError.
 */
export async function structuredCall<T>(
  schema: z.ZodType<T>,
  system: string,
  user: string,
  opts: { maxTokens?: number; timeoutMs?: number; label?: string } = {},
): Promise<{ data: T; provider: AiProvider; model: string } | null> {
  const provider = resolveAiProvider(env);
  if (provider === "offline-template") return null;
  const label = opts.label ?? "ai";
  const timeout = opts.timeoutMs ?? 50_000;

  if (provider === "anthropic") {
    client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout, maxRetries: 1 });
    try {
      const res = await client.beta.messages.parse({
        model: env.AI_MODEL,
        max_tokens: opts.maxTokens ?? 8000,
        system,
        output_config: { effort: "low", format: betaZodOutputFormat(schema) },
        messages: [{ role: "user", content: user }],
      });
      if (res.stop_reason === "refusal" || !res.parsed_output) throw new UserError("The AI couldn't complete this. Please try again.");
      return { data: res.parsed_output as T, provider, model: res.model };
    } catch (err) {
      if (err instanceof UserError) throw err;
      if (err instanceof Anthropic.RateLimitError) throw new AiBusyError("The AI service is busy. Please try again in a minute.");
      console.error(`[${label}] Anthropic error`, err instanceof Error ? err.message : err);
      throw new UserError("The AI service had a problem. Please try again.");
    }
  }

  const cfg = CHAT_PROVIDERS[provider];
  const model = cfg.model();
  const body = JSON.stringify(buildChatRequest(model, system, user, schema));
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(CHAT_ENDPOINTS[provider], {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key()}` },
        body,
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      console.error(`[${label}] ${cfg.name} request failed`, err instanceof Error ? err.name : err);
      res = null;
      continue;
    }
    if (res.status === 400 && attempt === 0 && isRetryableModelSlip(await res.clone().text().catch(() => ""))) continue;
    break;
  }
  if (!res) throw new UserError("The AI service had a problem. Please try again.");
  if (res.status === 429) throw new AiBusyError("The AI service is busy. Please try again in a minute.");
  if (!res.ok) {
    console.error(`[${label}] ${cfg.name} error`, res.status, (await res.text().catch(() => "")).slice(0, 300));
    throw new UserError("The AI service had a problem. Please try again.");
  }
  const outcome = parseChatResponse(await res.json(), schema, model);
  if (!outcome.ok) throw new UserError(outcome.reason === "refusal" ? "The AI declined this request." : "The AI returned an incomplete answer. Please try again.");
  return { data: outcome.data, provider, model: outcome.model };
}
