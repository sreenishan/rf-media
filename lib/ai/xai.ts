import { z } from "zod/v4";

/** xAI (Grok) chat completions API, which is OpenAI-compatible. */
export const XAI_URL = "https://api.x.ai/v1/chat/completions";

export function buildXaiRequest(model: string, system: string, user: string, schema: z.ZodType) {
  return {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: { name: "social_post", strict: true, schema: z.toJSONSchema(schema) } },
  };
}

export type XaiOutcome<T> =
  | { ok: true; data: T; model: string }
  | { ok: false; reason: "refusal" | "incomplete" };

/** Turns a chat completion body into validated content, or the reason it can't be used. */
export function parseXaiResponse<T>(body: unknown, schema: z.ZodType<T>, fallbackModel: string): XaiOutcome<T> {
  const choice = (body as { choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] })?.choices?.[0];
  if (choice?.message?.refusal) return { ok: false, reason: "refusal" };
  if (!choice?.message?.content || choice.finish_reason === "length") return { ok: false, reason: "incomplete" };
  let json: unknown;
  try {
    json = JSON.parse(choice.message.content);
  } catch {
    return { ok: false, reason: "incomplete" };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "incomplete" };
  const model = (body as { model?: string }).model ?? fallbackModel;
  return { ok: true, data: parsed.data, model };
}
