import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { cleanupFixtures, describeDb } from "../db-test-helpers";
import { getDb } from "../db";
import { users } from "../schema";
import { createLoginThrottle } from "../login-throttle";
import { loginWithPassword, registerUser } from "./auth";

describeDb("利用者の登録と認証", () => {
  const userIds: number[] = [];
  afterAll(async () => cleanupFixtures(userIds));
  it("パスワードをhashで保存し、誤った認証では最終ログインを更新せず、正しい認証だけ成功する", async () => {
    const name = `auth${randomUUID().replaceAll("-", "").slice(0, 24)}`;
    const password = "試験用のpassword";
    const registered = await registerUser(name, password);
    userIds.push(registered.id);
    const [saved] = await getDb()
      .select()
      .from(users)
      .where(eq(users.id, registered.id));
    expect(saved.pass_hash).not.toBe(password);
    expect(await bcrypt.compare(password, saved.pass_hash!)).toBe(true);
    await expect(registerUser(name, password)).rejects.toThrow();
    const admit = createLoginThrottle();
    const login = (user: string, value: string, source = "198.51.100.1") =>
      loginWithPassword(user, value, source, admit);
    expect(await login(name, "誤ったpassword")).toMatchObject({
      status: "invalid",
    });
    expect(await login(`${name}x`, password)).toMatchObject({
      status: "invalid",
    });
    expect(
      (await getDb().select().from(users).where(eq(users.id, registered.id)))[0]
        .last_login,
    ).toBeNull();
    expect(await login(name, password)).toEqual({
      status: "ok",
      user: registered,
    });
    expect(
      (await getDb().select().from(users).where(eq(users.id, registered.id)))[0]
        .last_login,
    ).toBeInstanceOf(Date);
  });
  it("同じユーザーIDを同時に登録すると1件だけ成功し、残りはユーザーIDの重複になる", async () => {
    const name = `auth${randomUUID().replaceAll("-", "").slice(0, 24)}`;
    // pyfltr: allow-comment — 全員が事前の重複確認を終えるまで待たせ、DBの一意制約だけで判定される状態を作る。
    const allChecked = Promise.withResolvers<void>();
    let waiting = 0;
    const hash = vi.spyOn(bcrypt, "hash").mockImplementation(async () => {
      if (++waiting === 4) allChecked.resolve();
      await allChecked.promise;
      return "dummy";
    });
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => registerUser(name, "password-1")),
    ).finally(() => hash.mockRestore());
    const succeeded = results.filter((r) => r.status === "fulfilled");
    userIds.push(...succeeded.map((r) => r.value.id));
    expect(succeeded).toHaveLength(1);
    expect(
      results.filter((r) => r.status === "rejected").map((r) => r.reason),
    ).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({ code: "user_id_conflict" }),
      ),
    );
  });
  it("ユーザーIDの大文字・小文字や末尾の空白を変えても、同じアカウントの失敗として数える", async () => {
    const name = `auth${randomUUID().replaceAll("-", "").slice(0, 24)}`;
    userIds.push((await registerUser(name, "password-1")).id);
    const throttle = createLoginThrottle();
    // pyfltr: allow-comment — 照合が遅い時に1秒の待ちが過ぎて結果が変わらないよう、時刻を止める。
    const admit: typeof throttle = (source, account) =>
      throttle(source, account, 0);
    const variants = [name, name.toUpperCase(), `${name} `, name, `${name}  `];
    for (const [index, user] of variants.entries())
      expect(
        await loginWithPassword(user, "wrong", `198.51.100.${index}`, admit),
      ).toMatchObject({ status: "invalid" });
    expect(
      await loginWithPassword(name, "password-1", "198.51.100.9", admit),
    ).toMatchObject({ status: "waiting" });
  });
});
