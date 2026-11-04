export type AiProvider = "anthropic" | "xai" | "groq" | "offline-template";

type AiSettings = { AI_PROVIDER?: "anthropic" | "xai" | "groq"; ANTHROPIC_API_KEY?: string; XAI_API_KEY?: string; GROQ_API_KEY?: string };

/**
 * Picks the provider that writes drafts. An explicit AI_PROVIDER wins when its key is set;
 * otherwise Anthropic, then xAI (Grok), then Groq, then the clearly labelled offline template generator.
 */
export function resolveAiProvider(s: AiSettings): AiProvider {
  if (s.AI_PROVIDER === "anthropic" && s.ANTHROPIC_API_KEY) return "anthropic";
  if (s.AI_PROVIDER === "xai" && s.XAI_API_KEY) return "xai";
  if (s.AI_PROVIDER === "groq" && s.GROQ_API_KEY) return "groq";
  if (s.ANTHROPIC_API_KEY) return "anthropic";
  if (s.XAI_API_KEY) return "xai";
  if (s.GROQ_API_KEY) return "groq";
  return "offline-template";
}

/** A key pasted into the wrong setting fails with a confusing auth error, so name the mistake. */
export function misplacedKeyWarning(s: AiSettings): string | null {
  if (s.ANTHROPIC_API_KEY?.startsWith("xai-")) return "ANTHROPIC_API_KEY holds an xAI (Grok) key. Move it to XAI_API_KEY.";
  if (s.XAI_API_KEY?.startsWith("sk-ant-")) return "XAI_API_KEY holds an Anthropic key. Move it to ANTHROPIC_API_KEY.";
  if (s.XAI_API_KEY?.startsWith("gsk_") || s.ANTHROPIC_API_KEY?.startsWith("gsk_")) return "This is a Groq key (groq.com). Move it to GROQ_API_KEY.";
  if (s.GROQ_API_KEY?.startsWith("xai-")) return "GROQ_API_KEY holds an xAI (Grok) key. Move it to XAI_API_KEY.";
  return null;
}
