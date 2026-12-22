import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";

import { getDb } from "../db";
import { users } from "../schema";
import { ApiError } from "../api-errors";
import {
  admitLogin,
  unknownAccount,
  type createLoginThrottle,
} from "../login-throttle";

export type UserInfo = {
  id: number;
  user: string;
};

export type LoginResult =
  | { status: "ok"; user: UserInfo }
  | { status: "invalid"; retryAfterMs: number }
  | { status: "waiting"; retryAfterMs: number };

export async function loginWithPassword(
  user: string,
  password: string,
  source: string,
  admit: ReturnType<typeof createLoginThrottle> = admitLogin,
): Promise<LoginResult> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.user, user))
    .limit(1);
  // pyfltr: allow-comment — DBは大文字・小文字などを区別しないため、入力ではなく見つかった利用者で数える。
  const account = row ? `id:${row.id}` : `name:${unknownAccount(user)}`;
  const admission = admit(source, account);
  if (!admission.admitted)
    return { status: "waiting", retryAfterMs: admission.retryAfterMs };
  try {
    if (!row?.pass_hash || !(await bcrypt.compare(password, row.pass_hash)))
      return { status: "invalid", retryAfterMs: admission.failed() };
    await db
      .update(users)
      .set({ last_login: new Date() })
      .where(eq(users.id, row.id));
  } catch (error) {
    admission.cancelled();
    throw error;
  }
  admission.succeeded();
  return { status: "ok", user: { id: row.id, user: row.user } };
}

export async function registerUser(
  userId: string,
  password: string,
): Promise<UserInfo> {
  const db = getDb();
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.user, userId))
    .limit(1);
  if (existing.length > 0) {
    throw new ApiError("user_id_conflict");
  }
  const passHash = await bcrypt.hash(password, 10);
  const result = await db
    .insert(users)
    .values({ user: userId, pass_hash: passHash, joined: new Date() });
  return { id: Number(result[0].insertId), user: userId };
}
