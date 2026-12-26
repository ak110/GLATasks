import { logFailure } from "#lib/server/service-log.ts";
import { and, eq, lte } from "drizzle-orm";
import { getDb } from "./db";
import { calorieAutoRecords, calorieRecords } from "./schema";
import {
  createZonedClock,
  nextRunAt as followingRunAt,
  offsetTimeZone,
} from "#lib/zoned-clock.ts";

export function collectDueCalorieAutoRecordRuns(
  nextRunAt: Date,
  now: Date,
  rule: { timeOfDay: string; timeZone: string },
): { consumedAts: Date[]; nextRunAt: Date } {
  const consumedAts: Date[] = [];
  const clock = createZonedClock(rule.timeZone);
  let next = nextRunAt;
  while (next.getTime() <= now.getTime()) {
    consumedAts.push(next);
    next = followingRunAt(rule.timeOfDay, clock, next);
  }
  return { consumedAts, nextRunAt: next };
}

export async function processCalorieAutoRecords(
  now: Date,
): Promise<{ userIds: number[]; succeeded: boolean }> {
  const db = getDb();
  const isDue = and(
    eq(calorieAutoRecords.enabled, 1),
    lte(calorieAutoRecords.next_run_at, now),
  );
  const candidates = await db
    .select({ id: calorieAutoRecords.id })
    .from(calorieAutoRecords)
    .where(isDue);
  const notifiedUserIds = new Set<number>();
  let succeeded = true;
  for (const { id } of candidates) {
    try {
      const userId = await db.transaction(async (tx) => {
        // pyfltr: allow-comment — 候補を読んだ後に削除・無効化・変更された設定を古い内容で実行しないよう、行を確保して読み直す。
        const [rule] = await tx
          .select()
          .from(calorieAutoRecords)
          .where(and(eq(calorieAutoRecords.id, id), isDue))
          .for("update");
        if (!rule) return undefined;
        const { consumedAts, nextRunAt } = collectDueCalorieAutoRecordRuns(
          rule.next_run_at,
          now,
          {
            timeOfDay: rule.time_of_day,
            timeZone: rule.time_zone ?? offsetTimeZone(rule.tz_offset_minutes),
          },
        );
        await tx.insert(calorieRecords).values(
          consumedAts.map((consumedAt) => ({
            user_id: rule.user_id,
            item_id: rule.item_id,
            consumed_at: consumedAt,
            quantity: rule.quantity,
            created: now,
            updated: now,
          })),
        );
        await tx
          .update(calorieAutoRecords)
          .set({ next_run_at: nextRunAt })
          .where(eq(calorieAutoRecords.id, id));
        return rule.user_id;
      });
      if (userId !== undefined) notifiedUserIds.add(userId);
    } catch {
      succeeded = false;
      logFailure("calorie", id);
    }
  }
  return { userIds: [...notifiedUserIds], succeeded };
}
