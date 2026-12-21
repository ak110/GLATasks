import type * as RefreshTokens from "./refresh-tokens";

type Row = {
  familyId: string;
  userId: number;
  expiresAt: Date;
  usedAt: Date | null;
};

// pyfltr: allow-comment — DBを使わない試験で、refresh-tokens.tsと同じ契約を1プロセスのメモリ上で満たす。
// pyfltr: allow-comment — 条件付き更新の排他は、各操作を待ちなしで同期的に終えることで再現する。
// pyfltr: allow-comment — 実DBでの排他と系列の削除はrefresh-tokens.test.tsが確かめる。
export function createMemoryRefreshTokens() {
  const rows = new Map<string, Row>();
  const generations = new Map<number, number>();

  const deleteExpired = () => {
    const now = new Date();
    for (const [hash, row] of rows) if (row.expiresAt < now) rows.delete(hash);
  };

  const api: typeof RefreshTokens = {
    async recordRefreshToken(issued) {
      deleteExpired();
      if (rows.has(issued.tokenHash)) throw new Error("ER_DUP_ENTRY");
      rows.set(issued.tokenHash, {
        familyId: issued.familyId,
        userId: issued.userId,
        expiresAt: issued.expiresAt,
        usedAt: null,
      });
    },
    async rotateRefreshToken({ tokenHash, legacy, next }) {
      deleteExpired();
      const now = new Date();
      const row = rows.get(tokenHash);
      let consumed = false;
      if (legacy) {
        if (!row) {
          rows.set(tokenHash, {
            familyId: next.familyId,
            userId: legacy.userId,
            expiresAt: legacy.expiresAt,
            usedAt: now,
          });
          consumed = true;
        }
      } else if (row && row.usedAt === null) {
        row.usedAt = now;
        consumed = true;
      }
      if (!consumed) {
        if (!row) return "unknown";
        for (const other of rows.values())
          if (other.familyId === row.familyId) other.usedAt ??= now;
        return "reused";
      }
      rows.set(next.tokenHash, {
        familyId: next.familyId,
        userId: next.userId,
        expiresAt: next.expiresAt,
        usedAt: null,
      });
      return "rotated";
    },
    async getSessionGeneration(userId) {
      return generations.get(userId) ?? 0;
    },
  };
  return { api, rows, generations };
}
