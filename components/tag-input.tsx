"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Free-text list input: type and press Enter or comma to add an item. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder,
  max = 30,
  prefix,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: {
  id?: string;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  max?: number;
  prefix?: string;
  /** Forwarded to the text input (Field wires these automatically when its htmlFor matches `id`). */
  "aria-describedby"?: string;
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
}) {
  const [draft, setDraft] = React.useState("");
  const add = (raw: string) => {
    const items = raw
      .split(",")
      .map((s) => s.trim().replace(prefix ? new RegExp(`^\\${prefix}`) : /^$/, ""))
      .filter(Boolean);
    const next = [...value];
    for (const item of items) if (!next.some((v) => v.toLowerCase() === item.toLowerCase()) && next.length < max) next.push(item);
    onChange(next);
    setDraft("");
  };
  return (
    <div
      className={cn(
        "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-2xl border border-border bg-surface px-2 py-1.5 shadow-[var(--shadow-card)] focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15",
        invalid && invalid !== "false" && "border-danger focus-within:border-danger focus-within:ring-danger/15",
      )}
    >
      {value.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-0.5 text-[13px] text-fg-2 ring-1 ring-border">
          {prefix}
          {tag}
          <button type="button" onClick={() => onChange(value.filter((v) => v !== tag))} aria-label={`Remove ${tag}`} className="-m-0.5 rounded p-0.5 text-muted hover:bg-hover hover:text-fg">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === ",") && draft.trim()) {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => draft.trim() && add(draft)}
        placeholder={value.length ? "" : placeholder}
        className="min-w-[8rem] flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-faint"
      />
    </div>
  );
}

/** Pill-style multi/single choice. */
export function ChoiceChips<T extends string>({
  options,
  value,
  onChange,
  multiple,
}: {
  options: { value: T; label: string; description?: string }[];
  value: T[];
  onChange: (value: T[]) => void;
  multiple?: boolean;
}) {
  const uid = React.useId();
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = value.includes(o.value);
        const descId = o.description ? `${uid}-${o.value}-desc` : undefined;
        return (
          <React.Fragment key={o.value}>
            <button
              type="button"
              aria-pressed={active}
              aria-describedby={descId}
              title={o.description}
              onClick={() => onChange(multiple ? (active ? value.filter((v) => v !== o.value) : [...value, o.value]) : [o.value])}
              className={cn(
                "rounded-2xl border px-3 py-1.5 text-[13px] font-medium transition-colors",
                active ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg-2 hover:border-border-strong hover:bg-subtle",
              )}
            >
              {o.label}
            </button>
            {/* Kept outside the button so it describes the chip without becoming part of its name. */}
            {descId && (
              <span id={descId} className="sr-only">
                {o.description}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
