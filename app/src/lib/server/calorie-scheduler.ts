import { logFailure } from "#lib/server/service-log.ts";
import { and, eq, lte } from "drizzle-orm";
import { getDb } from "./db";
import { calorieAutoRecords, calorieRecords } from "./schema";
import {
  createZonedClock,
  nextRunAt as followingRunAt,
  offsetTimeZone,
} from "./zoned-clock.ts";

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
  const rules = await db
    .select()
    .from(calorieAutoRecords)
    .where(
      and(
        eq(calorieAutoRecords.enabled, 1),
        lte(calorieAutoRecords.next_run_at, now),
      ),
    );
  const notifiedUserIds = new Set<number>();
  let succeeded = true;
  for (const rule of rules) {
    try {
      const { consumedAts, nextRunAt } = collectDueCalorieAutoRecordRuns(
        rule.next_run_at,
        now,
        {
          timeOfDay: rule.time_of_day,
          timeZone: rule.time_zone ?? offsetTimeZone(rule.tz_offset_minutes),
        },
      );
      await db.transaction(async (tx) => {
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
          .where(eq(calorieAutoRecords.id, rule.id));
      });
      notifiedUserIds.add(rule.user_id);
    } catch {
      succeeded = false;
      logFailure("calorie", rule.id);
    }
  }
  return { userIds: [...notifiedUserIds], succeeded };
}
