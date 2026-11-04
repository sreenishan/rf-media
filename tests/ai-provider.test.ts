import { describe, expect, it } from "vitest";
import { misplacedKeyWarning, resolveAiProvider } from "@/lib/ai/provider";
import { buildChatRequest, parseChatResponse } from "@/lib/ai/chat-completions";
import { generatedSchema } from "@/lib/ai/generate";

const draft = {
  hook: "Weekend brunch is back.",
  caption: "Three new vegan bowls this Saturday.",
  script: "",
  cta: "Reserve on WhatsApp",
  hashtags: ["brunch"],
  altText: "A bowl of fruit on a cafe table.",
  rationale: "Announces a concrete offer to local regulars.",
  platformNotes: "Post before 9 am.",
  reviewFlags: [],
};
const completion = (content: string | null, extra: Record<string, unknown> = {}) => ({
  model: "grok-4.7-0309",
  choices: [{ finish_reason: "stop", message: { content, ...extra } }],
});

describe("AI provider selection", () => {
  it("falls back from Anthropic to xAI to Groq to offline templates", () => {
    expect(resolveAiProvider({ ANTHROPIC_API_KEY: "sk-ant-1", XAI_API_KEY: "xai-1" })).toBe("anthropic");
    expect(resolveAiProvider({ XAI_API_KEY: "xai-1", GROQ_API_KEY: "gsk_1" })).toBe("xai");
    expect(resolveAiProvider({ GROQ_API_KEY: "gsk_1" })).toBe("groq");
    expect(resolveAiProvider({ ANTHROPIC_API_KEY: "" })).toBe("offline-template");
    expect(resolveAiProvider({})).toBe("offline-template");
  });

  it("honours AI_PROVIDER only when that provider has a key", () => {
    expect(resolveAiProvider({ AI_PROVIDER: "xai", ANTHROPIC_API_KEY: "sk-ant-1", XAI_API_KEY: "xai-1" })).toBe("xai");
    expect(resolveAiProvider({ AI_PROVIDER: "xai", ANTHROPIC_API_KEY: "sk-ant-1" })).toBe("anthropic");
    expect(resolveAiProvider({ AI_PROVIDER: "groq", ANTHROPIC_API_KEY: "sk-ant-1", GROQ_API_KEY: "gsk_1" })).toBe("groq");
  });

  it("names a key pasted into the wrong setting", () => {
    expect(misplacedKeyWarning({ ANTHROPIC_API_KEY: "xai-abc" })).toMatch(/XAI_API_KEY/);
    expect(misplacedKeyWarning({ XAI_API_KEY: "sk-ant-abc" })).toMatch(/ANTHROPIC_API_KEY/);
    expect(misplacedKeyWarning({ XAI_API_KEY: "gsk_abc" })).toMatch(/GROQ_API_KEY/);
    expect(misplacedKeyWarning({ GROQ_API_KEY: "xai-abc" })).toMatch(/XAI_API_KEY/);
    expect(misplacedKeyWarning({ GROQ_API_KEY: "gsk_abc" })).toBeNull();
    expect(misplacedKeyWarning({ ANTHROPIC_API_KEY: "sk-ant-abc", XAI_API_KEY: "xai-abc" })).toBeNull();
  });
});

describe("Chat completions (xAI Grok, Groq) generation", () => {
  it("requests strict JSON matching the draft schema", () => {
    const req = buildChatRequest("grok-4.7", "sys", "user", generatedSchema);
    expect(req.messages.map((m) => m.role)).toEqual(["system", "user"]);
    const schema = req.response_format.json_schema.schema as { required: string[]; additionalProperties: boolean };
    expect(req.response_format.json_schema.strict).toBe(true);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(expect.arrayContaining(["hook", "caption", "hashtags", "reviewFlags"]));
  });

  it("parses a valid completion and reports the model used", () => {
    const out = parseChatResponse(completion(JSON.stringify(draft)), generatedSchema, "grok-4.7");
    expect(out).toEqual({ ok: true, data: draft, model: "grok-4.7-0309" });
  });

  it("rejects refusals, truncated, malformed and off-schema output", () => {
    expect(parseChatResponse(completion(null, { refusal: "no" }), generatedSchema, "grok-4.7")).toEqual({ ok: false, reason: "refusal" });
    expect(parseChatResponse({ choices: [{ finish_reason: "length", message: { content: "{" } }] }, generatedSchema, "grok-4.7")).toEqual({ ok: false, reason: "incomplete" });
    expect(parseChatResponse(completion("not json"), generatedSchema, "grok-4.7")).toEqual({ ok: false, reason: "incomplete" });
    expect(parseChatResponse(completion(JSON.stringify({ hook: "x" })), generatedSchema, "grok-4.7")).toEqual({ ok: false, reason: "incomplete" });
    expect(parseChatResponse({}, generatedSchema, "grok-4.7")).toEqual({ ok: false, reason: "incomplete" });
  });
});
