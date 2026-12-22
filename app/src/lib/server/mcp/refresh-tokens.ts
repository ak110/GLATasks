import { and, eq, isNull, lt } from "drizzle-orm";
import { getDb } from "../db";
import { mcpRefreshTokens, users } from "../schema";

export interface IssuedRefreshToken {
  tokenHash: string;
  familyId: string;
  userId: number;
  expiresAt: Date;
}

export type RotationResult = "rotated" | "reused" | "unknown";

export async function recordRefreshToken(
  issued: IssuedRefreshToken,
): Promise<void> {
  await deleteExpired();
  await getDb().insert(mcpRefreshTokens).values(toRow(issued));
}

async function deleteExpired(): Promise<void> {
  await getDb()
    .delete(mcpRefreshTokens)
    .where(lt(mcpRefreshTokens.expires_at, new Date()));
}

// pyfltr: allow-comment — 未使用の行だけを条件付きで使用済みにし、同時の提示でも1要求だけが次のトークンを受け取る。
// pyfltr: allow-comment — 使用済みの再提示は漏えいとみなし、系列の全行を使用済みにする。行は期限まで残し、旧形式の印も消さない。
export async function rotateRefreshToken(params: {
  tokenHash: string;
  legacy?: { userId: number; expiresAt: Date };
  next: IssuedRefreshToken;
}): Promise<RotationResult> {
  await deleteExpired();
  const now = new Date();
  return getDb().transaction(async (tx) => {
    let consumed: boolean;
    if (params.legacy) {
      const [result] = await tx.insert(mcpRefreshTokens).ignore().values({
        token_hash: params.tokenHash,
        family_id: params.next.familyId,
        user_id: params.legacy.userId,
        expires_at: params.legacy.expiresAt,
        used_at: now,
      });
      consumed = result.affectedRows === 1;
    } else {
      const [result] = await tx
        .update(mcpRefreshTokens)
        .set({ used_at: now })
        .where(
          and(
            eq(mcpRefreshTokens.token_hash, params.tokenHash),
            isNull(mcpRefreshTokens.used_at),
          ),
        );
      consumed = result.affectedRows === 1;
    }
    if (!consumed) {
      const [row] = await tx
        .select({ familyId: mcpRefreshTokens.family_id })
        .from(mcpRefreshTokens)
        .where(eq(mcpRefreshTokens.token_hash, params.tokenHash))
        .limit(1);
      if (!row) return "unknown";
      const unusedInFamily = and(
        eq(mcpRefreshTokens.family_id, row.familyId),
        isNull(mcpRefreshTokens.used_at),
      );
      let remaining: unknown[];
      do {
        await tx
          .update(mcpRefreshTokens)
          .set({ used_at: now })
          .where(unusedInFamily);
        // pyfltr: allow-comment — 同時の取り替えの確定を待つ間に増えた後続のトークンも使用済みにする。
        remaining = await tx
          .select({ tokenHash: mcpRefreshTokens.token_hash })
          .from(mcpRefreshTokens)
          .where(unusedInFamily)
          .limit(1);
      } while (remaining.length > 0);
      return "reused";
    }
    await tx.insert(mcpRefreshTokens).values(toRow(params.next));
    return "rotated";
  });
}

export async function getSessionGeneration(
  userId: number,
): Promise<number | null> {
  const [row] = await getDb()
    .select({ generation: users.session_generation })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.generation ?? null;
}

function toRow(issued: IssuedRefreshToken) {
  return {
    token_hash: issued.tokenHash,
    family_id: issued.familyId,
    user_id: issued.userId,
    expires_at: issued.expiresAt,
  };
}
