import { eq } from "drizzle-orm";

import type { UserPreferences } from "#lib/schemas.ts";
import { UserPreferencesSchema } from "#lib/schemas.ts";
import { getDb } from "../db";
import { users } from "../schema";

function parsePreferences(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? { ...value }
      : {};
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {};
  }
}

export async function getUserPreferences(
  userId: number,
): Promise<UserPreferences> {
  const db = getDb();
  const rows = await db
    .select({ preferences: users.preferences })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (rows.length === 0) return {};
  const stored = parsePreferences(rows[0].preferences);
  const preferences: UserPreferences = {};
  for (const [key, schema] of Object.entries(UserPreferencesSchema.shape)) {
    if (!Object.hasOwn(stored, key)) continue;
    const result = schema.safeParse(stored[key]);
    if (result.success) Object.assign(preferences, { [key]: result.data });
  }
  return preferences;
}

export async function updateUserPreferences(
  userId: number,
  preferences: UserPreferences,
): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ preferences: users.preferences })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for("update");
    if (rows.length === 0) return;

    const current = parsePreferences(rows[0].preferences);

    await tx
      .update(users)
      .set({ preferences: JSON.stringify({ ...current, ...preferences }) })
      .where(eq(users.id, userId));
  });
}
