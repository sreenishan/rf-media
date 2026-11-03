import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

/** True when running against PostgreSQL (staging/production); SQLite is used for local development. */
export const isPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "");

/**
 * Case-insensitive "contains" filter for user-facing search. SQLite's LIKE is already
 * case-insensitive for ASCII; PostgreSQL needs `mode: "insensitive"` (not accepted by the SQLite client).
 */
export function searchText(value: string): { contains: string } {
  return (isPostgres ? { contains: value, mode: "insensitive" } : { contains: value }) as { contains: string };
}
