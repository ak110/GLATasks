import { ApiError } from "../api-errors";

import { SCHEDULE_UTC_OFFSET_MS } from "#lib/date-time.ts";
import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, min } from "drizzle-orm";
import type { z } from "zod";

import type {
  CreateScheduleSchema,
  UpdateScheduleSchema,
} from "../schedule-schemas";
import { getDb } from "../db";
import { parseScheduleRule, ruleForCreation } from "../schedule-rule";
import { lists, schedules } from "../schema";
import {
  parseTags,
  serializeTags,
  toUtcIso,
  getOwnedList,
  lockOwnedLists,
} from "./common";

export type ScheduleInfo = ReturnType<typeof toScheduleInfo>;

type UpdateScheduleData = Omit<
  z.infer<typeof UpdateScheduleSchema>,
  "scheduleId"
>;

function toScheduleInfo(row: typeof schedules.$inferSelect) {
  return {
    id: row.id,
    listId: row.list_id,
    title: row.title,
    tags: parseTags(row.tags),
    rrule: row.rrule,
    lastFired: row.last_fired ? toUtcIso(row.last_fired) : null,
    enabled: row.enabled === 1,
    sortOrder: row.sort_order,
  };
}

export async function listSchedules(
  userId: number,
  listId: number,
): Promise<ScheduleInfo[]> {
  await getOwnedList(listId, userId);
  const db = getDb();
  const rows = await db
    .select()
    .from(schedules)
    .where(eq(schedules.list_id, listId))
    .orderBy(asc(schedules.sort_order));
  return rows.map(toScheduleInfo);
}

export async function createSchedule(
  userId: number,
  input: z.infer<typeof CreateScheduleSchema>,
): Promise<ScheduleInfo> {
  await getOwnedList(input.listId, userId);
  const db = getDb();
  const now = new Date();
  const [{ minOrder }] = await db
    .select({ minOrder: min(schedules.sort_order) })
    .from(schedules)
    .where(eq(schedules.list_id, input.listId));
  const sortOrder = minOrder === null ? 0 : minOrder - 1000;
  const result = await db
    .insert(schedules)
    .values({
      list_id: input.listId,
      title: input.title,
      tags: serializeTags(input.tags ?? []),
      rrule: ruleForCreation(input.rrule, now),
      enabled: 1,
      sort_order: sortOrder,
      created: now,
      updated: now,
    })
    .$returningId();
  const rows = await db
    .select()
    .from(schedules)
    .where(eq(schedules.id, result[0]!.id))
    .limit(1);
  return toScheduleInfo(rows[0]!);
}

function sameRule(saved: string, submitted: string, now: Date) {
  const current = parseScheduleRule(saved);
  if (!current) return false;
  // pyfltr: allow-comment — 保存の応答を失うと、初回の実行後でも編集画面は補正前の開始日を送る。保存済みの開始日時で同じ補正を再現する。
  const start = new Date(current.start - SCHEDULE_UTC_OFFSET_MS);
  const normalized =
    start <= now ? ruleForCreation(submitted, start) : submitted;
  return isDeepStrictEqual(parseScheduleRule(normalized), current);
}

export async function updateSchedule(
  userId: number,
  scheduleId: number,
  data: UpdateScheduleData,
): Promise<ScheduleInfo> {
  return getDb().transaction(async (tx) => {
    const [candidate] = await tx
      .select({ listId: schedules.list_id })
      .from(schedules)
      .innerJoin(lists, eq(schedules.list_id, lists.id))
      .where(and(eq(schedules.id, scheduleId), eq(lists.user_id, userId)));
    if (!candidate) throw new ApiError("schedule_not_found");
    await lockOwnedLists(tx, userId, [candidate.listId]);
    const [current] = await tx
      .select()
      .from(schedules, { forceIndex: "PRIMARY" })
      .where(
        and(
          eq(schedules.id, scheduleId),
          eq(schedules.list_id, candidate.listId),
        ),
      )
      .for("update");
    if (!current) throw new ApiError("schedule_not_found");

    const now = new Date();
    const updates: Partial<typeof schedules.$inferInsert> = { updated: now };
    if (data.title !== undefined) updates.title = data.title;
    if (data.tags !== undefined) updates.tags = serializeTags(data.tags);
    if (data.enabled !== undefined) updates.enabled = data.enabled ? 1 : 0;
    if (data.rrule !== undefined && !sameRule(current.rrule, data.rrule, now)) {
      updates.rrule = ruleForCreation(data.rrule, now);
      // pyfltr: allow-comment — last_fired は検索区間に含まない。新規登録と同じく保存時刻ちょうどの予定も初回に含める。
      updates.last_fired = new Date(now.getTime() - 1);
    } else if (data.enabled && !current.enabled) {
      updates.last_fired = now;
    }
    await tx.update(schedules).set(updates).where(eq(schedules.id, scheduleId));
    const [saved] = await tx
      .select()
      .from(schedules)
      .where(eq(schedules.id, scheduleId));
    return toScheduleInfo(saved!);
  });
}

export async function deleteSchedule(
  userId: number,
  scheduleId: number,
): Promise<void> {
  const db = getDb();
  const owned = await db
    .select({ id: schedules.id })
    .from(schedules)
    .innerJoin(lists, eq(schedules.list_id, lists.id))
    .where(and(eq(schedules.id, scheduleId), eq(lists.user_id, userId)))
    .limit(1);
  if (owned.length === 0) return;
  await db.delete(schedules).where(eq(schedules.id, owned[0].id));
}
