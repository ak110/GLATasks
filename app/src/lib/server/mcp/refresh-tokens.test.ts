import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";

import {
  cleanupFixtures,
  createFixtureUser,
  describeDb,
  runningQueryCount,
} from "../db-test-helpers";
import { getDb } from "../db";
import { mcpRefreshTokens, users } from "../schema";
import {
  getSessionGeneration,
  recordRefreshToken,
  rotateRefreshToken,
  type IssuedRefreshToken,
} from "./refresh-tokens";

const EXPIRES_AT = new Date("2099-01-01T00:00:00.000Z");

function issued(userId: number, familyId: string): IssuedRefreshToken {
  return {
    tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "0"),
    familyId,
    userId,
    expiresAt: EXPIRES_AT,
  };
}

async function familyRows(familyId: string) {
  return getDb()
    .select()
    .from(mcpRefreshTokens)
    .where(eq(mcpRefreshTokens.family_id, familyId));
}

vi.setConfig({ testTimeout: 30_000 });

describeDb("MCPのrefresh tokenの保存", () => {
  const userIds: number[] = [];
  afterAll(async () => cleanupFixtures(userIds));

  async function newUser(): Promise<number> {
    const userId = await createFixtureUser();
    userIds.push(userId);
    return userId;
  }

  it("取り替えは1回だけ成功し、使用済みの再提示で系列の全トークンを使用済みにする", async () => {
    const userId = await newUser();
    const familyId = randomUUID();
    const first = issued(userId, familyId);
    await recordRefreshToken(first);
    const second = issued(userId, familyId);

    expect(
      await rotateRefreshToken({ tokenHash: first.tokenHash, next: second }),
    ).toBe("rotated");
    const rows = await familyRows(familyId);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.expires_at.getTime() === +EXPIRES_AT)).toBe(
      true,
    );

    expect(
      await rotateRefreshToken({
        tokenHash: first.tokenHash,
        next: issued(userId, familyId),
      }),
    ).toBe("reused");
    expect(
      (await familyRows(familyId)).every((row) => row.used_at !== null),
    ).toBe(true);
    expect(
      await rotateRefreshToken({
        tokenHash: second.tokenHash,
        next: issued(userId, familyId),
      }),
    ).toBe("reused");
    expect(
      await rotateRefreshToken({
        tokenHash: issued(userId, familyId).tokenHash,
        next: issued(userId, familyId),
      }),
    ).toBe("unknown");
  });

  it("同じトークンの同時の取り替えは高々1回成功する", async () => {
    const userId = await newUser();
    const familyId = randomUUID();
    const first = issued(userId, familyId);
    await recordRefreshToken(first);

    const results = await Promise.all(
      [0, 1].map(() =>
        rotateRefreshToken({
          tokenHash: first.tokenHash,
          next: issued(userId, familyId),
        }),
      ),
    );
    expect(results.toSorted()).toEqual(["reused", "rotated"]);
    const rows = await familyRows(familyId);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.used_at !== null)).toBe(true);
  });

  it("使用済みの再提示は、確定を待った取り替えの後続トークンも使用済みにする", async () => {
    const userId = await newUser();
    const familyId = randomUUID();
    const token = (prefix: string) => {
      const next = issued(userId, familyId);
      return { ...next, tokenHash: `${prefix}${next.tokenHash.slice(1)}` };
    };
    const [first, second, third] = [token("5"), token("9"), token("1")];
    // pyfltr: allow-comment — 期限切れの行の削除は範囲の次の行も待つため、確定済みの行を間に置いて系列の失効まで進める。
    await recordRefreshToken({
      ...issued(userId, randomUUID()),
      expiresAt: new Date("2098-01-01T00:00:00.000Z"),
    });
    await recordRefreshToken(first);
    await rotateRefreshToken({ tokenHash: first.tokenHash, next: second });

    const waitForQuery = (start: string, includes: string) =>
      expect
        .poll(
          () =>
            runningQueryCount(
              (query) => query.startsWith(start) && query.includes(includes),
            ),
          { timeout: 10_000 },
        )
        .toBe(1);
    let rotation: Promise<unknown> | undefined;
    let replay: Promise<unknown> | undefined;
    try {
      await getDb().transaction(async (blocker) => {
        await blocker.insert(mcpRefreshTokens).values({
          token_hash: third.tokenHash,
          family_id: randomUUID(),
          user_id: userId,
          expires_at: EXPIRES_AT,
        });
        rotation = rotateRefreshToken({
          tokenHash: second.tokenHash,
          next: third,
        });
        void rotation.catch(() => {});
        await waitForQuery("insert into `mcp_refresh_token`", third.tokenHash);
        replay = rotateRefreshToken({
          tokenHash: first.tokenHash,
          next: issued(userId, familyId),
        });
        void replay.catch(() => {});
        await waitForQuery("update `mcp_refresh_token`", familyId);
        await blocker
          .delete(mcpRefreshTokens)
          .where(eq(mcpRefreshTokens.token_hash, third.tokenHash));
      });
    } finally {
      await Promise.allSettled([rotation, replay]);
    }
    expect(await rotation).toBe("rotated");
    expect(await replay).toBe("reused");
    const rows = await familyRows(familyId);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.used_at !== null)).toBe(true);
  });

  it("旧形式のトークンは1回だけ取り替え、同時の提示でも高々1回成功する", async () => {
    const userId = await newUser();
    const tokenHash = randomUUID().replaceAll("-", "").padEnd(64, "1");
    const legacy = { userId, expiresAt: EXPIRES_AT };
    const results = await Promise.all(
      [0, 1].map(() =>
        rotateRefreshToken({
          tokenHash,
          legacy,
          next: issued(userId, randomUUID()),
        }),
      ),
    );
    expect(results.toSorted()).toEqual(["reused", "rotated"]);
    expect(
      await rotateRefreshToken({
        tokenHash,
        legacy,
        next: issued(userId, randomUUID()),
      }),
    ).toBe("reused");
  });

  it("取り替えの時も期限切れの他系列の行を消し、期限内の使用済みの印は残す", async () => {
    const userId = await newUser();
    const insertExpired = async () => {
      const expired = issued(userId, randomUUID());
      await getDb()
        .insert(mcpRefreshTokens)
        .values({
          token_hash: expired.tokenHash,
          family_id: expired.familyId,
          user_id: userId,
          expires_at: new Date("2000-01-01T00:00:00.000Z"),
        });
      return expired.tokenHash;
    };
    const exists = async (tokenHash: string) =>
      (
        await getDb()
          .select()
          .from(mcpRefreshTokens)
          .where(eq(mcpRefreshTokens.token_hash, tokenHash))
      ).length === 1;

    const familyId = randomUUID();
    const current = issued(userId, familyId);
    await recordRefreshToken(current);
    const expiredBeforeCurrent = await insertExpired();
    expect(
      await rotateRefreshToken({
        tokenHash: current.tokenHash,
        next: issued(userId, familyId),
      }),
    ).toBe("rotated");
    expect(await exists(expiredBeforeCurrent)).toBe(false);
    expect(await exists(current.tokenHash)).toBe(true);

    const legacyHash = randomUUID().replaceAll("-", "").padEnd(64, "2");
    const expiredBeforeLegacy = await insertExpired();
    expect(
      await rotateRefreshToken({
        tokenHash: legacyHash,
        legacy: { userId, expiresAt: EXPIRES_AT },
        next: issued(userId, randomUUID()),
      }),
    ).toBe("rotated");
    expect(await exists(expiredBeforeLegacy)).toBe(false);
    expect(await exists(legacyHash)).toBe(true);
  });

  it("記録の時に期限切れの行を消し、利用者の世代を返す", async () => {
    const userId = await newUser();
    const expired = {
      ...issued(userId, randomUUID()),
      expiresAt: new Date("2000-01-01T00:00:00.000Z"),
    };
    await getDb().insert(mcpRefreshTokens).values({
      token_hash: expired.tokenHash,
      family_id: expired.familyId,
      user_id: userId,
      expires_at: expired.expiresAt,
    });
    await recordRefreshToken(issued(userId, randomUUID()));
    expect(
      await getDb()
        .select()
        .from(mcpRefreshTokens)
        .where(eq(mcpRefreshTokens.token_hash, expired.tokenHash)),
    ).toEqual([]);

    await getDb()
      .update(users)
      .set({ session_generation: 3 })
      .where(eq(users.id, userId));
    expect(await getSessionGeneration(userId)).toBe(3);
    expect(await getSessionGeneration(-1)).toBeNull();
  });
});
