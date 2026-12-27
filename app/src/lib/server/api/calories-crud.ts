import { ApiError } from "../api-errors";

import { and, desc, eq, gte, isNotNull, lt, or, sql } from "drizzle-orm";
import {
  countDays,
  localMinuteToUtc,
  parseLocalDate,
  parseLocalTime,
} from "#lib/calorie-date.ts";
import type { z } from "zod";
import {
  calculateWindow,
  createZonedClock,
  nextRunAt,
  resolveTimeZone,
} from "#lib/zoned-clock.ts";
import { recordTotalKcal } from "#lib/calorie-summary.ts";
import {
  type BulkCreateCalorieRecordsInput,
  type BulkDeleteCalorieRecordsInput,
  type CalorieAutoRecordInput,
  type CalorieItemCsvRow,
  type CalorieItemInput,
  type CalorieRecordCsvRow,
  type CalorieRecordInput,
  type ListCalorieRecordsInput,
  type UpdateCalorieAutoRecordInput,
  type UpdateCalorieItemInput,
  type UpdateCalorieRecordSchema,
} from "#lib/schemas.ts";
import { getDb } from "../db";
import { calorieAutoRecords, calorieItems, calorieRecords } from "../schema";
import {
  hasDbErrorCode,
  isDuplicateEntry,
  resolveEdit,
  type DbConnection,
} from "./common";

export type CalorieItem = Awaited<ReturnType<typeof getCalorieItems>>[number];
export type CalorieRecord = Awaited<ReturnType<typeof selectRecords>>[number];
export type CalorieAutoRecord = Awaited<
  ReturnType<typeof getCalorieAutoRecords>
>[number];

function isReferencedRow(error: unknown): boolean {
  return hasDbErrorCode(error, "ER_ROW_IS_REFERENCED_2");
}

async function assertOwnedItem(
  userId: number,
  itemId: number,
  db: DbConnection = getDb(),
): Promise<void> {
  const rows = await db
    .select({ id: calorieItems.id })
    .from(calorieItems)
    .where(and(eq(calorieItems.id, itemId), eq(calorieItems.user_id, userId)))
    .limit(1);
  if (rows.length === 0) throw new ApiError("calorie_item_not_found");
}

export async function getCalorieItems(userId: number) {
  const itemId = sql`${calorieItems}.${sql.identifier(calorieItems.id.name)}`;
  const rows = await getDb()
    .select({
      id: calorieItems.id,
      name: calorieItems.name,
      kcal: calorieItems.kcal,
      note: calorieItems.note,
      recordCount:
        sql<number>`(SELECT COUNT(*) FROM ${calorieRecords} WHERE ${calorieRecords.item_id} = ${itemId} AND ${calorieRecords.user_id} = ${userId})`.mapWith(
          Number,
        ),
      autoRecordCount:
        sql<number>`(SELECT COUNT(*) FROM ${calorieAutoRecords} WHERE ${calorieAutoRecords.item_id} = ${itemId} AND ${calorieAutoRecords.user_id} = ${userId})`.mapWith(
          Number,
        ),
    })
    .from(calorieItems)
    .where(eq(calorieItems.user_id, userId))
    // pyfltr: allow-comment — 列は完全一致の照合順序のため、表の並びは大文字小文字などを区別しない順を指定する。
    .orderBy(
      sql`${calorieItems.name} COLLATE utf8mb4_uca1400_ai_ci`,
      calorieItems.name,
    );
  return rows;
}

export async function createCalorieItem(
  userId: number,
  input: CalorieItemInput,
): Promise<void> {
  const now = new Date();
  try {
    await getDb()
      .insert(calorieItems)
      .values({
        user_id: userId,
        name: input.name,
        kcal: input.kcal,
        note: input.note,
        request_id: input.requestId ?? null,
        created: now,
        updated: now,
      });
  } catch (error) {
    if (isDuplicateEntry(error)) {
      if (await createdByRequest(userId, input.requestId)) return;
      throw new ApiError("calorie_item_name_conflict", { cause: error });
    }
    throw error;
  }
}

async function createdByRequest(
  userId: number,
  requestId: string | undefined,
): Promise<boolean> {
  if (requestId === undefined) return false;
  const rows = await getDb()
    .select({ id: calorieItems.id })
    .from(calorieItems)
    .where(
      and(
        eq(calorieItems.user_id, userId),
        eq(calorieItems.request_id, requestId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function updateCalorieItem(
  userId: number,
  input: UpdateCalorieItemInput,
): Promise<void> {
  await assertOwnedItem(userId, input.itemId);
  try {
    await getDb()
      .update(calorieItems)
      .set({
        name: input.name,
        kcal: input.kcal,
        note: input.note,
        updated: new Date(),
      })
      .where(
        and(
          eq(calorieItems.id, input.itemId),
          eq(calorieItems.user_id, userId),
        ),
      );
  } catch (error) {
    if (isDuplicateEntry(error)) {
      throw new ApiError("calorie_item_name_conflict", { cause: error });
    }
    throw error;
  }
}

export async function deleteCalorieItem(
  userId: number,
  itemId: number,
): Promise<void> {
  try {
    await getDb()
      .delete(calorieItems)
      .where(
        and(eq(calorieItems.id, itemId), eq(calorieItems.user_id, userId)),
      );
  } catch (error) {
    if (isReferencedRow(error)) {
      throw new ApiError("calorie_item_in_use", { cause: error });
    }
    throw error;
  }
}

export function ownRecordCondition(userId: number) {
  return and(
    eq(calorieRecords.user_id, userId),
    or(
      isNotNull(calorieRecords.temporary_name),
      eq(calorieItems.user_id, userId),
    ),
  );
}

async function selectRecords(
  userId: number,
  range?: { start: Date; endExclusive?: Date },
) {
  const rangeCondition = range
    ? and(
        gte(calorieRecords.consumed_at, range.start),
        range.endExclusive &&
          lt(calorieRecords.consumed_at, range.endExclusive),
      )
    : undefined;
  const rows = await getDb()
    .select({
      id: calorieRecords.id,
      itemId: calorieRecords.item_id,
      itemName: sql<string>`COALESCE(${calorieRecords.temporary_name}, ${calorieItems.name})`,
      itemKcal: calorieItems.kcal,
      temporaryName: calorieRecords.temporary_name,
      consumedAt: calorieRecords.consumed_at,
      quantity: calorieRecords.quantity,
    })
    .from(calorieRecords)
    .leftJoin(calorieItems, eq(calorieItems.id, calorieRecords.item_id))
    .where(and(ownRecordCondition(userId), rangeCondition))
    .orderBy(desc(calorieRecords.consumed_at), desc(calorieRecords.id));
  return rows.map(({ temporaryName, ...row }) => ({
    ...row,
    consumedAt: row.consumedAt.toISOString(),
    totalKcal: recordTotalKcal({ ...row, temporaryName }),
    temporary: temporaryName !== null,
  }));
}

export async function getCalorieRecords(
  userId: number,
  input: ListCalorieRecordsInput,
  now = new Date(),
) {
  const range = calculateWindow(input.windowOffset, input, now);
  return {
    records: await selectRecords(userId, {
      start: range.start,
      endExclusive: input.windowOffset === 0 ? undefined : range.endExclusive,
    }),
    windowOffset: input.windowOffset,
    range,
  };
}

export async function getAllCalorieRecords(
  userId: number,
): Promise<CalorieRecord[]> {
  return selectRecords(userId);
}

async function recordTargetValues(
  userId: number,
  input: { itemId?: number; temporaryName?: string },
  db: DbConnection,
): Promise<{ item_id: number | null; temporary_name: string | null }> {
  if (input.temporaryName !== undefined) {
    return { item_id: null, temporary_name: input.temporaryName };
  }
  if (input.itemId === undefined) throw new ApiError("calorie_item_not_found");
  await assertOwnedItem(userId, input.itemId, db);
  return { item_id: input.itemId, temporary_name: null };
}

function toMinute(date: Date): number {
  return Math.floor(date.getTime() / 60_000);
}

// pyfltr: allow-comment — 数量の単位は一時項目（kcal）と品目（個数）で違うため、対象と数量を1つの項目として比べる。
function recordContent(record: {
  itemId?: number | null;
  temporaryName?: string | null;
  quantity: number;
}): string {
  return JSON.stringify([
    record.itemId ?? null,
    record.temporaryName ?? null,
    record.quantity,
  ]);
}

export async function createCalorieRecord(
  userId: number,
  input: CalorieRecordInput,
  db: DbConnection = getDb(),
): Promise<number> {
  const target = await recordTargetValues(userId, input, db);
  const now = new Date();
  const [{ insertId }] = await db
    .insert(calorieRecords)
    .values({
      user_id: userId,
      ...target,
      consumed_at: localMinuteToUtc(input.consumedAt, input.tzOffsetMinutes),
      quantity: input.quantity,
      request_id: input.requestId ?? null,
      created: now,
      updated: now,
    })
    .onDuplicateKeyUpdate({ set: { id: sql`LAST_INSERT_ID(id)` } });
  return insertId;
}

export async function updateCalorieRecord(
  userId: number,
  input: z.input<typeof UpdateCalorieRecordSchema>,
  connection?: DbConnection,
): Promise<void> {
  if (!connection) {
    await getDb().transaction((tx) => updateCalorieRecord(userId, input, tx));
    return;
  }
  const db = connection;
  const [existing] = await db
    .select()
    .from(calorieRecords)
    .where(
      and(
        eq(calorieRecords.id, input.recordId),
        eq(calorieRecords.user_id, userId),
      ),
    )
    .limit(1)
    .for("update");
  if (!existing) throw new ApiError("calorie_record_not_found");
  const consumedAt = localMinuteToUtc(input.consumedAt, input.tzOffsetMinutes);
  const { base, overwrite = false } = input;
  const writesTime =
    !base ||
    resolveEdit(
      {
        base: toMinute(new Date(base.consumedAt)),
        current: toMinute(existing.consumed_at),
        next: toMinute(consumedAt),
      },
      overwrite,
    );
  const writesContent =
    !base ||
    resolveEdit(
      {
        base: recordContent(base),
        current: recordContent({
          itemId: existing.item_id,
          temporaryName: existing.temporary_name,
          quantity: existing.quantity,
        }),
        next: recordContent(input),
      },
      overwrite,
    );
  await db
    .update(calorieRecords)
    .set({
      ...(writesContent && {
        ...(await recordTargetValues(userId, input, db)),
        quantity: input.quantity,
      }),
      ...(writesTime && { consumed_at: consumedAt }),
      updated: new Date(),
    })
    .where(
      and(
        eq(calorieRecords.id, input.recordId),
        eq(calorieRecords.user_id, userId),
      ),
    );
}

export async function deleteCalorieRecord(
  userId: number,
  recordId: number,
): Promise<void> {
  await getDb()
    .delete(calorieRecords)
    .where(
      and(eq(calorieRecords.id, recordId), eq(calorieRecords.user_id, userId)),
    );
}

export async function bulkCreateCalorieRecords(
  userId: number,
  input: BulkCreateCalorieRecordsInput,
): Promise<{ added: number }> {
  const start = parseLocalDate(input.startDate);
  const days = countDays(start, parseLocalDate(input.endDate));
  await assertOwnedItem(userId, input.itemId);
  const time = parseLocalTime(input.timeOfDay);
  const clock = createZonedClock(resolveTimeZone(input));
  const now = new Date();
  const values = Array.from({ length: Math.max(days, 0) }, (_, index) => ({
    user_id: userId,
    item_id: input.itemId,
    consumed_at: clock.toUtc({ ...start, day: start.day + index }, time),
    quantity: input.quantity,
    created: now,
    updated: now,
  }));
  if (values.length > 0) await getDb().insert(calorieRecords).values(values);
  return { added: values.length };
}

export async function bulkDeleteCalorieRecords(
  userId: number,
  input: BulkDeleteCalorieRecordsInput,
): Promise<{ deleted: number }> {
  const start = parseLocalDate(input.startDate);
  const end = parseLocalDate(input.endDate);
  await assertOwnedItem(userId, input.itemId);
  const midnight = { hour: 0, minute: 0 };
  const clock = createZonedClock(resolveTimeZone(input));
  const [result] = await getDb()
    .delete(calorieRecords)
    .where(
      and(
        eq(calorieRecords.user_id, userId),
        eq(calorieRecords.item_id, input.itemId),
        gte(calorieRecords.consumed_at, clock.toUtc(start, midnight)),
        lt(
          calorieRecords.consumed_at,
          clock.toUtc({ ...end, day: end.day + 1 }, midnight),
        ),
      ),
    );
  return { deleted: result.affectedRows };
}

export async function getCalorieAutoRecords(userId: number) {
  const rows = await getDb()
    .select({
      id: calorieAutoRecords.id,
      itemId: calorieAutoRecords.item_id,
      itemName: calorieItems.name,
      timeOfDay: calorieAutoRecords.time_of_day,
      quantity: calorieAutoRecords.quantity,
      enabled: calorieAutoRecords.enabled,
    })
    .from(calorieAutoRecords)
    .innerJoin(
      calorieItems,
      and(
        eq(calorieItems.id, calorieAutoRecords.item_id),
        eq(calorieItems.user_id, userId),
      ),
    )
    .where(eq(calorieAutoRecords.user_id, userId))
    .orderBy(calorieAutoRecords.time_of_day, calorieAutoRecords.id);
  return rows.map((row) => ({ ...row, enabled: row.enabled === 1 }));
}

async function assertOwnedAutoRecord(
  userId: number,
  autoRecordId: number,
): Promise<void> {
  const rows = await getDb()
    .select({ id: calorieAutoRecords.id })
    .from(calorieAutoRecords)
    .where(
      and(
        eq(calorieAutoRecords.id, autoRecordId),
        eq(calorieAutoRecords.user_id, userId),
      ),
    )
    .limit(1);
  if (rows.length === 0) throw new ApiError("calorie_auto_record_not_found");
}

function autoRecordValues(input: CalorieAutoRecordInput, now: Date) {
  const timeZone = resolveTimeZone(input);
  return {
    item_id: input.itemId,
    time_of_day: input.timeOfDay,
    quantity: input.quantity,
    enabled: input.enabled ? 1 : 0,
    tz_offset_minutes: input.tzOffsetMinutes,
    time_zone: timeZone,
    next_run_at: nextRunAt(input.timeOfDay, createZonedClock(timeZone), now),
    updated: now,
  };
}

export async function createCalorieAutoRecord(
  userId: number,
  input: CalorieAutoRecordInput,
  now = new Date(),
): Promise<void> {
  await assertOwnedItem(userId, input.itemId);
  await getDb()
    .insert(calorieAutoRecords)
    .values({
      user_id: userId,
      ...autoRecordValues(input, now),
      request_id: input.requestId ?? null,
      created: now,
    })
    .onDuplicateKeyUpdate({ set: { id: sql`id` } });
}

export async function updateCalorieAutoRecord(
  userId: number,
  input: UpdateCalorieAutoRecordInput,
  now = new Date(),
): Promise<void> {
  await assertOwnedItem(userId, input.itemId);
  await assertOwnedAutoRecord(userId, input.autoRecordId);
  await getDb()
    .update(calorieAutoRecords)
    .set(autoRecordValues(input, now))
    .where(
      and(
        eq(calorieAutoRecords.id, input.autoRecordId),
        eq(calorieAutoRecords.user_id, userId),
      ),
    );
}

export async function deleteCalorieAutoRecord(
  userId: number,
  autoRecordId: number,
): Promise<void> {
  await getDb()
    .delete(calorieAutoRecords)
    .where(
      and(
        eq(calorieAutoRecords.id, autoRecordId),
        eq(calorieAutoRecords.user_id, userId),
      ),
    );
}

export async function importCalorieItems(
  userId: number,
  rows: CalorieItemCsvRow[],
): Promise<{ added: number; updated: number }> {
  if (new Set(rows.map((row) => row.name)).size !== rows.length) {
    throw new ApiError("calorie_csv_duplicate_item");
  }
  let added = 0;
  let updated = 0;
  await getDb().transaction(async (tx) => {
    const existing = await tx
      .select({ id: calorieItems.id, name: calorieItems.name })
      .from(calorieItems)
      .where(eq(calorieItems.user_id, userId))
      .for("update");
    const existingByName = new Map(existing.map((item) => [item.name, item]));
    const now = new Date();
    for (const row of rows) {
      const item = existingByName.get(row.name);
      if (item) {
        await tx
          .update(calorieItems)
          .set({ kcal: row.kcal, note: row.note, updated: now })
          .where(
            and(eq(calorieItems.id, item.id), eq(calorieItems.user_id, userId)),
          );
        updated += 1;
      } else {
        await tx.insert(calorieItems).values({
          user_id: userId,
          name: row.name,
          kcal: row.kcal,
          note: row.note,
          created: now,
          updated: now,
        });
        added += 1;
      }
    }
  });
  return { added, updated };
}

export async function importCalorieRecords(
  userId: number,
  rows: CalorieRecordCsvRow[],
  zone: { timeZone?: string; tzOffsetMinutes: number },
): Promise<{ added: number }> {
  const items = await getCalorieItems(userId);
  const itemIds = new Map(items.map((item) => [item.name, item.id]));
  const clock = createZonedClock(resolveTimeZone(zone));
  const values = rows.map((row) => {
    const itemId = row.temporary ? null : itemIds.get(row.item_name);
    if (itemId === undefined) throw new ApiError("calorie_csv_unknown_item");
    const [date, time] = row.consumed_at.split(" ");
    const now = new Date();
    return {
      user_id: userId,
      item_id: itemId,
      temporary_name: row.temporary ? row.item_name : null,
      consumed_at: clock.toUtc(parseLocalDate(date), parseLocalTime(time)),
      quantity: row.quantity,
      created: now,
      updated: now,
    };
  });
  if (values.length > 0) {
    await getDb().transaction(async (tx) => {
      await tx.insert(calorieRecords).values(values);
    });
  }
  return { added: values.length };
}
