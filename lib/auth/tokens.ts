import "server-only";
import { db } from "@/lib/db";
import { randomToken, sha256 } from "@/lib/crypto";

type TokenType = "verify_email" | "reset_password";
const TTL: Record<TokenType, number> = { verify_email: 48 * 3600_000, reset_password: 3600_000 };

export async function issueToken(userId: string, type: TokenType) {
  const token = randomToken();
  // Invalidate earlier unused tokens of the same type.
  await db.authToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } });
  await db.authToken.create({
    data: { userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TTL[type]) },
  });
  return token;
}

/** Marks the token used and returns its userId, or null if invalid/expired/used. */
export async function consumeToken(token: string, type: TokenType): Promise<string | null> {
  const record = await db.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!record || record.type !== type || record.usedAt || record.expiresAt < new Date()) return null;
  const updated = await db.authToken.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  return updated.count === 1 ? record.userId : null;
}
