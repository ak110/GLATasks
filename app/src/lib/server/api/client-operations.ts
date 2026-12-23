import { and, eq } from "drizzle-orm";

import { getDb } from "../db";
import { clientOperations } from "../schema";
import { isDuplicateEntry, type DbConnection } from "./common";

// pyfltr: allow-comment — 同じ`requestId`の操作を1回だけ実行し、送り直しには前回の対象のIDを返す
// pyfltr: allow-comment — 操作の行を本体の書き込みより先に同じトランザクションで追加する。
// pyfltr: allow-comment — 同時に届いた送り直しは、先の要求が確定するまで一意キーで待つ。
// pyfltr: allow-comment — 本体が失敗すると操作の行も残らないため、同じ`requestId`でやり直せる。
export async function runOnce(
  userId: number,
  requestId: string | undefined,
  run: (db?: DbConnection) => Promise<number>,
): Promise<number> {
  if (requestId === undefined) return run();
  return getDb().transaction(async (db) => {
    const operation = and(
      eq(clientOperations.user_id, userId),
      eq(clientOperations.request_id, requestId),
    );
    try {
      await db.insert(clientOperations).values({
        user_id: userId,
        request_id: requestId,
        created: new Date(),
      });
    } catch (error) {
      if (!isDuplicateEntry(error)) throw error;
      const [done] = await db
        .select({ targetId: clientOperations.target_id })
        .from(clientOperations)
        .where(operation);
      if (done?.targetId == null) throw error;
      return done.targetId;
    }
    const targetId = await run(db);
    await db
      .update(clientOperations)
      .set({ target_id: targetId })
      .where(operation);
    return targetId;
  });
}
