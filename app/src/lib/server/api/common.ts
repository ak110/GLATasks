import { ApiError } from "../api-errors";

import { and, eq, sql } from "drizzle-orm";

import { TAG_COLOR_KEYS } from "#lib/schemas.ts";
import type { TagColorKey, TagInfo } from "#lib/schemas.ts";
import { compareTagName } from "../../tag-sort";
import { getDb } from "../db";
import { lists } from "../schema";

type Database = ReturnType<typeof getDb>;
export type DbConnection =
  Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// pyfltr: allow-comment — drizzle-ormはドライバーのエラーをDrizzleQueryErrorで包み、元のエラーを`cause`へ置くため、両方を調べる。
export function hasDbErrorCode(error: unknown, code: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  return [error, "cause" in error ? error.cause : undefined].some(
    (candidate) =>
      typeof candidate === "object" &&
      candidate !== null &&
      "code" in candidate &&
      candidate.code === code,
  );
}

export function isDuplicateEntry(error: unknown): boolean {
  return hasDbErrorCode(error, "ER_DUP_ENTRY");
}

// pyfltr: allow-comment — 後から届いた編集の1項目を、編集前の値・今の値と比べて書き込むかを返す
// pyfltr: allow-comment — 利用者が変えていない項目は、別の端末の変更を残すため書き込まない。
// pyfltr: allow-comment — 双方が別の値へ変えた項目は、上書きの指定がなければ`edit_conflict`で断る。
export function resolveEdit<T>(
  { base, current, next }: { base: T; current: T; next: T },
  overwrite: boolean,
): boolean {
  if (current === base || current === next) return true;
  if (next === base) return false;
  if (!overwrite) throw new ApiError("edit_conflict");
  return true;
}

export function toUtcIso(dt: Date): string {
  return dt.toISOString();
}

export function fromUtcIso(isoStr: string): Date {
  return new Date(isoStr);
}

export function parseTags(raw: string | null | undefined): TagInfo[] {
  if (!raw) return [];
  const knownColors = new Set<string>(TAG_COLOR_KEYS);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: TagInfo[] = [];
    for (const v of parsed) {
      if (
        typeof v === "object" &&
        v !== null &&
        typeof (v as { name: unknown }).name === "string" &&
        typeof (v as { color: unknown }).color === "string" &&
        knownColors.has((v as { color: string }).color)
      ) {
        const item = v as { name: string; color: string };
        result.push({ name: item.name, color: item.color as TagColorKey });
      }
    }
    result.sort(compareTagName);
    return result;
  } catch {
    return [];
  }
}

export function serializeTags(value: TagInfo[]): string {
  return JSON.stringify(value);
}

// SSOTは #lib/text-split.ts。サーバー・クライアント両方から参照されるため
// このファイルでは re-export のみとし、片側で再実装しない。
export { splitTitle, splitNotes } from "#lib/text-split.ts";

export async function touchListUpdated(
  listId: number,
  db: DbConnection = getDb(),
): Promise<void> {
  await db
    .update(lists)
    .set({
      // pyfltr: allow-comment — 同じ秒でも304を返さないよう、行ロック取得後の値から最低1秒進める。
      last_updated: sql`GREATEST(CURRENT_TIMESTAMP, ${lists.last_updated} + INTERVAL 1 SECOND)`,
    })
    .where(eq(lists.id, listId));
}

export async function getOwnedList(
  listId: number,
  userId: number,
  db: DbConnection = getDb(),
) {
  const rows = await db
    .select()
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.user_id, userId)))
    .limit(1);
  if (rows.length === 0) throw new ApiError("not_found_or_forbidden");
  return rows[0];
}

export async function lockOwnedLists(
  db: DbConnection,
  userId: number,
  listIds: number[],
) {
  const locked = new Map<number, typeof lists.$inferSelect>();
  for (const listId of [...new Set(listIds)].sort((a, b) => a - b)) {
    const [list] = await db
      .select()
      .from(lists, { forceIndex: "PRIMARY" })
      .where(and(eq(lists.id, listId), eq(lists.user_id, userId)))
      .for("update");
    if (!list) throw new ApiError("not_found_or_forbidden");
    locked.set(listId, list);
  }
  return locked;
}
