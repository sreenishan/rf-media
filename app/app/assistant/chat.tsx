"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUp, Info, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { MAX_QUESTION, SUGGESTED_QUESTIONS } from "@/lib/assistant";
import { cn } from "@/lib/utils";
import { askQuestion, type AssistantReply } from "./actions";

type Message = { role: "user"; content: string } | { role: "assistant"; content: string; reply: AssistantReply };

export function AssistantChat({ ai }: { ai: { used: number; limit: number } }) {
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [draft, setDraft] = React.useState("");
  const [used, setUsed] = React.useState(ai.used);
  const end = React.useRef<HTMLDivElement>(null);
  const { run, pending } = useAction(askQuestion, { success: () => undefined });

  // Braces matter: newer browsers return a Promise from scrollIntoView, and React would try to call
  // an effect's return value as its cleanup function.
  React.useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pending]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (question.length < 2 || pending) return;
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((m) => [...m, { role: "user", content: question }]);
    setDraft("");
    const r = await run({ question, history });
    if (r?.ok && r.data) {
      setUsed((u) => u + 1);
      const reply = r.data as AssistantReply;
      setMessages((m) => [...m, { role: "assistant", content: reply.answer, reply }]);
    } else {
      setMessages((m) => m.slice(0, -1));
      setDraft(question);
    }
  };

  return (
    <Card className="flex min-h-[60vh] flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-5" aria-live="polite">
        {messages.length === 0 && (
          <div className="mx-auto max-w-xl py-6 text-center">
            <span className="mx-auto mb-3 flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary">
              <Sparkles className="size-5" />
            </span>
            <p className="font-medium text-fg">Ask about your own results, plan and leads</p>
            <p className="mt-1 text-sm text-muted">Answers use only this workspace&apos;s data, with links to where each number comes from.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button key={q} type="button" onClick={() => ask(q)} className="rounded-full border border-border bg-surface px-3 py-1.5 text-[13px] text-fg-2 transition-colors hover:border-primary/40 hover:text-primary">
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-sm whitespace-pre-line text-white">{m.content}</p>
            </div>
          ) : (
            <div key={i} className="max-w-[90%] space-y-2">
              <div className="rounded-2xl rounded-bl-md border border-border bg-subtle/60 px-4 py-3 text-sm whitespace-pre-line text-fg">{m.content}</div>
              {!m.reply.answeredFromData && (
                <p className="flex items-start gap-1.5 text-xs text-muted">
                  <Info className="mt-0.5 size-3.5 shrink-0" /> Your data doesn&apos;t cover this yet, so this isn&apos;t a data-backed answer.
                </p>
              )}
              {m.reply.unverified.length > 0 && (
                <p className="flex items-start gap-1.5 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  Couldn&apos;t match {m.reply.unverified.join(", ")} to your data. Check before relying on {m.reply.unverified.length === 1 ? "it" : "them"}.
                </p>
              )}
              {m.reply.sources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted">Based on:</span>
                  {m.reply.sources.map((s) => (
                    <Link key={s.id} href={s.href} className="rounded-full border border-border px-2 py-0.5 text-fg-2 hover:border-primary/40 hover:text-primary">
                      {s.title}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ),
        )}
        {pending && (
          <div className="flex items-center gap-2 text-sm text-muted">
            <Sparkles className="size-4 animate-pulse text-primary" /> Looking at your data…
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        className="border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <div className="flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_QUESTION))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(draft);
              }
            }}
            placeholder="Ask about your results, best times, what to post, campaigns…"
            aria-label="Your question"
            className="max-h-40 min-h-11 flex-1 resize-none"
            rows={1}
          />
          <Button type="submit" size="icon" aria-label="Ask" loading={pending} disabled={draft.trim().length < 2 || used >= ai.limit}>
            <ArrowUp />
          </Button>
        </div>
        <p className={cn("mt-1.5 text-xs text-muted", used >= ai.limit && "text-warning")}>
          Each question uses 1 AI generation ({used.toLocaleString("en-IN")} of {ai.limit.toLocaleString("en-IN")} used this month). Answers can be wrong; check the linked pages for decisions.
        </p>
      </form>
    </Card>
  );
}
