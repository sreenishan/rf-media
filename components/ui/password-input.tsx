"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

/** Password field with a show/hide toggle. Takes every Input prop except `type`. */
export const PasswordInput = React.forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">>(
  function PasswordInput({ className, ...props }, ref) {
    const [show, setShow] = React.useState(false);
    return (
      <div className="relative">
        <Input
          ref={ref}
          {...props}
          type={show ? "text" : "password"}
          // While revealed, stop mobile keyboards from "correcting" the password.
          {...(show ? { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } : {})}
          className={cn("pr-10 [&::-ms-reveal]:hidden", className)}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          disabled={props.disabled}
          aria-label="Show password"
          aria-pressed={show}
          title={show ? "Hide password" : "Show password"}
          aria-controls={props.id}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-muted hover:text-fg disabled:pointer-events-none disabled:opacity-50"
        >
          {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
    );
  },
);
