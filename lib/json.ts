import type { z } from "zod";

/** Parse a JSON string column, falling back when invalid. Optionally validate with a schema. */
export function parseJson<T>(value: string | null | undefined, fallback: T, schema?: z.ZodType<T>): T {
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(value);
    if (schema) {
      const result = schema.safeParse(parsed);
      return result.success ? result.data : fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export const toJson = (value: unknown) => JSON.stringify(value ?? null);

export function stringList(value: string | null | undefined): string[] {
  const parsed = parseJson<unknown>(value, []);
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
}
