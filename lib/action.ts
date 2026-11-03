import "server-only";
import { ZodError, type z } from "zod";
import { ForbiddenError, authorize, type WorkspaceContext } from "@/lib/workspace";
import type { Permission } from "@/lib/permissions";

export type ActionResult<T = unknown> =
  | { ok: true; data?: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

/** Domain error whose message is safe to show to the user. */
export class UserError extends Error {}

export function fail(error: string, fieldErrors?: Record<string, string[] | undefined>): ActionResult<never> {
  return { ok: false, error, fieldErrors };
}

/**
 * Wraps a server action: authorizes against the active workspace, validates input with zod,
 * and converts known errors into a serializable result. Unknown errors are logged, not leaked.
 */
export function workspaceAction<S extends z.ZodTypeAny, T>(
  permission: Permission,
  schema: S,
  handler: (input: z.infer<S>, ctx: WorkspaceContext) => Promise<ActionResult<T> | void>,
) {
  return async (input: z.input<S>): Promise<ActionResult<T>> => {
    try {
      const ctx = await authorize(permission);
      const parsed = schema.safeParse(input);
      if (!parsed.success) {
        return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors as Record<string, string[]>);
      }
      return (await handler(parsed.data, ctx)) ?? { ok: true };
    } catch (err) {
      return toActionError(err);
    }
  };
}

export function toActionError(err: unknown): ActionResult<never> {
  if (err instanceof ForbiddenError || err instanceof UserError) return fail(err.message);
  if (err instanceof ZodError) return fail("Invalid input.");
  // Re-throw Next.js control-flow errors (redirect / notFound).
  if (err && typeof err === "object" && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_")) {
    throw err;
  }
  console.error("[action] unexpected error", err);
  return fail("Something went wrong. Please try again.");
}
