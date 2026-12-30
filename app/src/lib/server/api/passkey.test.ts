import { randomUUID } from "node:crypto";
import { SettingsService } from "@simplewebauthn/server";
import { and, eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { cleanupFixtures, describeDb } from "../db-test-helpers";
import { getDb } from "../db";
import { getEnv } from "../env";
import { authChallenges, passkeys, users } from "../schema";
import { publicPasskey, recover } from "./passkey-public";
import { issueAutoAddGrant, manageSecurity, listSecurity } from "./security";
import {
  ATTESTED,
  authenticator,
  cookieJar,
  USER_PRESENT,
} from "./passkey-test-fixture";
import { beginAuthentication } from "./passkey-webauthn";
import {
  createSessionToken,
  getSessionCookieName,
  sessionIdOf,
  verifySessionToken,
} from "../session";
import { getSessionGeneration } from "./passkey-common";
import { readRecoveryCookie } from "../passkey-cookies";
import { loginWithPassword, registerUser } from "./auth";
import { security } from "../operations/security";
import { sendEvent } from "../sse";
import { SSE_EVENTS } from "#lib/sse-events.ts";

vi.mock("../sse", () => ({ sendEvent: vi.fn() }));
vi.mock("../env", () => ({
  getEnv: vi.fn(() => ({
    WEBAUTHN_RP_ID: "example.test",
    WEBAUTHN_ORIGINS: "https://example.test",
  })),
  getJwtSecret: () => Buffer.alloc(32, 7).toString("base64"),
}));

describeDb("パスキーの認証と復旧の不変条件", () => {
  const ids: number[] = [];
  afterAll(async () => {
    await cleanupFixtures(ids);
  });
  async function begin(key = authenticator()) {
    const jar = cookieJar();
    const name = `pk${randomUUID().replaceAll("-", "").slice(0, 24)}`;
    const start = await publicPasskey(
      { action: "beginRegister", userId: name },
      jar.cookies,
    );
    if (!start.options || !("user" in start.options))
      throw new Error("登録オプションがない。");
    return { jar, name, key, options: start.options };
  }
  async function registered() {
    const fixture = await begin();
    const response = fixture.key.register(fixture.options.challenge);
    const result = await publicPasskey(
      { action: "finishRegister", response },
      fixture.jar.cookies,
    );
    const [user] = await getDb()
      .select()
      .from(users)
      .where(eq(users.user, fixture.name));
    ids.push(user.id);
    if (!("codes" in result) || !result.codes)
      throw new Error("復旧コードがない。");
    return { ...fixture, user, codes: result.codes, response };
  }

  it("実際に変更したパスキーだけ、認証済みの所有者へ通知する", async () => {
    const owner = await registered();
    const other = await registered();
    const ctx = {
      userId: owner.user.id,
      cookies: owner.jar.cookies,
      tabId: "test-tab",
    };
    const send = vi.mocked(sendEvent);
    send.mockClear();

    await security.manage(ctx, {
      action: "rename",
      id: other.key.id,
      name: "別人のパスキー",
    });
    await security.manage(ctx, {
      action: "rename",
      id: owner.key.id,
      name: "新しい名前",
    });
    await security.manage(ctx, {
      action: "rename",
      id: owner.key.id,
      name: "新しい名前",
    });
    await expect(
      security.manage(ctx, {
        action: "finishAdd",
        response: owner.response,
        name: "登録開始なし",
      }),
    ).rejects.toThrow();
    expect(send.mock.calls).toEqual([
      [owner.user.id, SSE_EVENTS.passkeysUpdated, "test-tab"],
    ]);
  });
  async function proof(
    fixture: Awaited<ReturnType<typeof registered>>,
    jar = fixture.jar,
  ) {
    const begin = await beginAuthentication(fixture.user.id);
    jar.values.set("__Host-gla-reauth", begin.id);
    return {
      response: fixture.key.authenticate(
        begin.options.challenge,
        fixture.options.user.id,
      ),
    };
  }
  it("本人確認後15分の境界・再確認・全操作の省略条件をserverで強制する", async () => {
    const f = await registered();
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Math.floor(Date.now() / 1000) * 1000;
    vi.setSystemTime(start);
    try {
      f.jar.values.set(
        getSessionCookieName(),
        await createSessionToken(f.user.id, f.user.session_generation),
      );
      const actions = [
        { action: "beginAdd" },
        { action: "delete", id: "missing-key" },
        { action: "password", password: "recent-pass" },
        { action: "codes" },
        { action: "prepareDisable" },
      ] as const;
      expect(
        (await listSecurity(f.user.id, f.jar.cookies)).authenticatedUntil,
      ).toBe(start + 900_000);
      expect((await listSecurity(f.user.id)).authenticatedUntil).toBe(0);
      for (const action of actions)
        await expect(
          manageSecurity(f.user.id, f.jar.cookies, action),
        ).resolves.toBeDefined();
      await expect(
        manageSecurity(f.user.id, f.jar.cookies, {
          action: "codes",
          proof: { password: "wrong" },
        }),
      ).rejects.toThrow("auth_failed");
      vi.setSystemTime(start + 900_000);
      for (const action of actions)
        await expect(
          manageSecurity(f.user.id, f.jar.cookies, action),
        ).resolves.toBeDefined();
      vi.setSystemTime(start + 900_001);
      expect(
        (await listSecurity(f.user.id, f.jar.cookies)).authenticatedUntil,
      ).toBe(0);
      for (const action of actions)
        await expect(
          manageSecurity(f.user.id, f.jar.cookies, action),
        ).rejects.toThrow("auth_failed");
      await manageSecurity(f.user.id, f.jar.cookies, {
        action: "codes",
        proof: { password: "recent-pass" },
      });
      const until = start + 1_800_000;
      expect(
        (await listSecurity(f.user.id, f.jar.cookies)).authenticatedUntil,
      ).toBe(until);
      await expect(
        manageSecurity(f.user.id, f.jar.cookies, { action: "codes" }),
      ).resolves.toBeDefined();
      const disable = await manageSecurity(f.user.id, f.jar.cookies, {
        action: "prepareDisable",
      });
      if (!disable.attemptId)
        throw new Error(
          "無効化challengeがない。manageSecurityのprepareDisableの戻り値を確認する。",
        );
      await manageSecurity(f.user.id, f.jar.cookies, {
        action: "confirmDisable",
        attemptId: disable.attemptId,
        saved: true,
      });
      await expect(
        manageSecurity(f.user.id, f.jar.cookies, {
          action: "delete",
          id: f.key.id,
        }),
      ).rejects.toThrow("last_passkey");
      expect((await listSecurity(f.user.id)).passkeys).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([true, false])(
    "PQC対応=%sでも新規・追加・復旧の登録方式と保護条件を維持する",
    async (pqc) => {
      const runtime = vi
        .spyOn(SettingsService, "runtimeSupportsPQC")
        .mockReturnValue(pqc);
      try {
        const f = await registered();
        const added = await manageSecurity(f.user.id, f.jar.cookies, {
          action: "beginAdd",
          proof: await proof(f),
        });
        await publicPasskey(
          { action: "recover", userId: f.name, code: f.codes[0] },
          f.jar.cookies,
        );
        const recovery = await publicPasskey(
          { action: "beginRecovery" },
          f.jar.cookies,
        );
        if (!recovery.options || !("user" in recovery.options))
          throw new Error("復旧の登録オプションがない。");
        for (const options of [f.options, added.options, recovery.options]) {
          expect(options).toMatchObject({
            pubKeyCredParams: [
              { alg: -8, type: "public-key" },
              { alg: -7, type: "public-key" },
              { alg: -257, type: "public-key" },
            ],
            authenticatorSelection: {
              residentKey: "required",
              userVerification: "required",
            },
            attestation: "none",
          });
          expect(
            options?.authenticatorSelection?.authenticatorAttachment,
          ).toBeUndefined();
          expect(options?.hints).toEqual([]);
        }
        expect(added.options?.excludeCredentials).toContainEqual({
          id: f.key.id,
          type: "public-key",
        });
        expect(recovery.options?.excludeCredentials).toContainEqual({
          id: f.key.id,
          type: "public-key",
        });
      } finally {
        runtime.mockRestore();
      }
    },
  );
  it("パスキーだけで登録し、本人確認・消費済みchallenge・旧パスワードを検証する", async () => {
    const f = await registered();
    expect(f.user.pass_hash).toBeNull();
    await expect(
      publicPasskey(
        { action: "finishRegister", response: f.response },
        f.jar.cookies,
      ),
    ).rejects.toThrow("challenge_expired");
    await expect(
      publicPasskey({ action: "beginRegister", userId: f.name }, f.jar.cookies),
    ).rejects.toThrow("user_id_conflict");
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "password",
      password: "old-pass",
      proof: await proof(f),
    });
    expect(
      await loginWithPassword(f.name, "old-pass", "198.51.100.1"),
    ).toMatchObject({ status: "ok" });
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "prepareDisable",
      proof: { password: "old-pass" },
    });
    const disableA = await manageSecurity(f.user.id, f.jar.cookies, {
      action: "prepareDisable",
      proof: await proof(f),
    });
    const disableB = await manageSecurity(f.user.id, f.jar.cookies, {
      action: "prepareDisable",
      proof: await proof(f),
    });
    if (
      !disableA.attemptId ||
      !disableB.attemptId ||
      !disableA.codes ||
      !disableB.codes
    )
      throw new Error("無効化用コードがない。");
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "confirmDisable",
        attemptId: disableA.attemptId,
        saved: true,
      }),
    ).rejects.toThrow("challenge_expired");
    expect((await listSecurity(f.user.id)).passwordEnabled).toBe(true);
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "confirmDisable",
      attemptId: disableB.attemptId,
      saved: true,
    });
    await expect(recover(f.name, disableA.codes[0])).rejects.toThrow(
      "recovery_failed",
    );
    await expect(recover(f.name, disableB.codes[0])).resolves.toMatchObject({
      id: f.user.id,
    });
    expect(
      await loginWithPassword(f.name, "old-pass", "198.51.100.1"),
    ).toMatchObject({ status: "invalid" });
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "delete",
        id: f.key.id,
        proof: await proof(f),
      }),
    ).rejects.toThrow("last_passkey");
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "codes",
        proof: { password: "old-pass" },
      }),
    ).rejects.toThrow("auth_failed");
  });
  it("誤ったorigin・RP IDと期限切れではアカウントを作らず、登録同時送信は1回だけ成功する", async () => {
    const f = await begin();
    for (const response of [
      f.key.register(f.options.challenge, "https://evil.test"),
      f.key.register(f.options.challenge, "https://example.test", "evil.test"),
    ]) {
      await expect(
        publicPasskey({ action: "finishRegister", response }, f.jar.cookies),
      ).rejects.toThrow("auth_failed");
    }
    expect(
      await getDb().select().from(users).where(eq(users.user, f.name)),
    ).toHaveLength(0);
    const attempt = f.jar.values.get("__Host-gla-register")!;
    await getDb()
      .update(authChallenges)
      .set({ expires: new Date(Date.now() - 1000) })
      .where(eq(authChallenges.id, attempt));
    await expect(
      publicPasskey(
        {
          action: "finishRegister",
          response: f.key.register(f.options.challenge),
        },
        f.jar.cookies,
      ),
    ).rejects.toThrow("challenge_expired");
    const fresh = await begin();
    const response = fresh.key.register(fresh.options.challenge);
    const results = await Promise.allSettled([
      publicPasskey({ action: "finishRegister", response }, fresh.jar.cookies),
      publicPasskey({ action: "finishRegister", response }, fresh.jar.cookies),
    ]);
    const [user] = await getDb()
      .select()
      .from(users)
      .where(eq(users.user, fresh.name));
    ids.push(user.id);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await getDb()
        .select()
        .from(passkeys)
        .where(eq(passkeys.user_id, user.id)),
    ).toHaveLength(1);
  });
  it("登録の開始後に同じユーザーIDが登録されたら、ユーザーIDの重複を返し資格情報を残さない", async () => {
    const f = await begin();
    ids.push((await registerUser(f.name, "password-1")).id);
    await expect(
      publicPasskey(
        {
          action: "finishRegister",
          response: f.key.register(f.options.challenge),
        },
        f.jar.cookies,
      ),
    ).rejects.toMatchObject({ code: "user_id_conflict" });
    expect(
      await getDb().select().from(passkeys).where(eq(passkeys.id, f.key.id)),
    ).toEqual([]);
  });
  it("登録・再発行・パスワード無効化の復旧コードは、どれも32文字の小文字16進数になる", async () => {
    const f = await registered();
    for (const action of ["codes", "prepareDisable"] as const) {
      const result = await manageSecurity(f.user.id, f.jar.cookies, {
        action,
        proof: await proof(f),
      });
      if (!("codes" in result) || !result.codes)
        throw new Error("復旧コードがない。");
      for (const codes of [f.codes, result.codes]) {
        expect(new Set(codes).size).toBe(10);
        expect(codes.every((code) => /^[0-9a-f]{32}$/.test(code))).toBe(true);
      }
    }
  });
  it("別アカウントの資格情報・user handle・origin・RP IDを拒否する", async () => {
    const a = await registered();
    const b = await registered();
    for (const [challenge, handle] of [
      ["wrong-challenge", a.options.user.id],
      [undefined, b.options.user.id],
    ]) {
      const begin = await beginAuthentication(a.user.id);
      const response = a.key.authenticate(
        challenge ?? begin.options.challenge,
        handle,
      );
      a.jar.values.set("__Host-gla-reauth", begin.id);
      await expect(
        manageSecurity(a.user.id, a.jar.cookies, {
          action: "codes",
          proof: { response },
        }),
      ).rejects.toThrow("auth_failed");
    }
    const begin = await beginAuthentication(b.user.id);
    b.jar.values.set("__Host-gla-reauth", begin.id);
    await expect(
      manageSecurity(b.user.id, b.jar.cookies, {
        action: "codes",
        proof: {
          response: a.key.authenticate(
            begin.options.challenge,
            a.options.user.id,
          ),
        },
      }),
    ).rejects.toThrow("auth_failed");
    for (const [origin, rp] of [
      ["https://evil.test", "example.test"],
      ["https://example.test", "evil.test"],
    ]) {
      const start = await beginAuthentication(a.user.id);
      a.jar.values.set("__Host-gla-reauth", start.id);
      await expect(
        manageSecurity(a.user.id, a.jar.cookies, {
          action: "codes",
          proof: {
            response: a.key.authenticate(
              start.options.challenge,
              a.options.user.id,
              origin,
              rp,
            ),
          },
        }),
      ).rejects.toThrow("auth_failed");
    }
  });
  it("再認証は本人の資格情報だけを候補にし、user handleの省略を再認証でだけ受理する", async () => {
    const f = await registered();
    await registered();
    const start = await beginAuthentication(f.user.id);
    expect(start.options.allowCredentials).toEqual([
      { id: f.key.id, type: "public-key", transports: ["internal"] },
    ]);
    f.jar.values.set("__Host-gla-reauth", start.id);
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "codes",
        proof: {
          response: f.key.authenticate(start.options.challenge, undefined),
        },
      }),
    ).resolves.toHaveProperty("codes");

    const login = await loginOptions();
    expect(login.options.allowCredentials ?? []).toEqual([]);
    await expect(
      publicPasskey(
        {
          action: "finishLogin",
          response: f.key.authenticate(login.options.challenge, undefined),
        },
        login.jar.cookies,
      ),
    ).rejects.toThrow("auth_failed");
  });
  it.each(["並行登録", "再発行"])(
    "同じ復旧コードで始めた登録は先に完了した1件だけを許す: %s",
    async (scenario) => {
      const f = await registered();
      const start = async () => {
        const { cookies } = cookieJar();
        await publicPasskey(
          { action: "recover", userId: f.name, code: f.codes[0] },
          cookies,
        );
        const { options } = await publicPasskey(
          { action: "beginRecovery" },
          cookies,
        );
        if (!options) throw new Error("登録オプションがない。");
        const response = authenticator().register(options.challenge);
        return () =>
          publicPasskey({ action: "finishRecovery", response }, cookies);
      };
      const first = await start();
      if (scenario === "再発行") {
        await manageSecurity(f.user.id, f.jar.cookies, { action: "codes" });
        await expect(first()).rejects.toThrow("recovery_session_expired");
        return;
      }
      const second = await start();
      const results = await Promise.allSettled([first(), second()]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        results.find((r) => r.status === "rejected")?.reason,
      ).toMatchObject({ message: "recovery_session_expired" });
    },
  );
  it("中断後に同じ復旧コードでやり直せ、復旧状態は登録だけを許し、完了で旧資格情報・コード・セッションを失効する", async () => {
    const f = await registered();
    const oldSession = await createSessionToken(f.user.id);
    const check = {
      action: "recover",
      userId: f.name,
      code: f.codes[0],
    } as const;
    await publicPasskey(check, f.jar.cookies);
    expect(
      await verifySessionToken(
        f.jar.values.get("__Host-gla-recovery")!,
        getSessionGeneration,
      ),
    ).toBeNull();
    await expect(readRecoveryCookie(cookieJar().cookies)).rejects.toThrow(
      "recovery_session_expired",
    );
    const start = await publicPasskey(
      { action: "beginRecovery" },
      f.jar.cookies,
    );
    if (!start.options || !("user" in start.options))
      throw new Error("登録オプションがない。");
    await publicPasskey(check, f.jar.cookies);
    const retry = await publicPasskey(
      { action: "beginRecovery" },
      f.jar.cookies,
    );
    if (!retry.options || !("user" in retry.options))
      throw new Error("登録オプションがない。");
    const next = authenticator();
    await publicPasskey(
      {
        action: "finishRecovery",
        response: next.register(retry.options.challenge),
      },
      f.jar.cookies,
    );
    expect(
      await verifySessionToken(oldSession, getSessionGeneration),
    ).toBeNull();
    expect(
      await getDb()
        .select()
        .from(passkeys)
        .where(and(eq(passkeys.user_id, f.user.id), eq(passkeys.id, f.key.id))),
    ).toHaveLength(0);
    await expect(recover(f.name, f.codes[0])).rejects.toThrow(
      "recovery_failed",
    );
    await expect(recover(f.name, f.codes[1])).rejects.toThrow(
      "recovery_failed",
    );
    expect(
      await verifySessionToken(
        f.jar.values.get("__Host-gla-session")!,
        getSessionGeneration,
      ),
    ).toBe(f.user.id);
    const login = await publicPasskey({ action: "beginLogin" }, f.jar.cookies);
    if (!login.options) throw new Error("認証オプションがない。");
    await publicPasskey(
      {
        action: "finishLogin",
        response: next.authenticate(
          login.options.challenge,
          retry.options.user.id,
        ),
      },
      f.jar.cookies,
    );
  });
  it("同時削除でも認証手段を残し、別ブラウザーのchallengeと再発行前の復旧コードを拒否する", async () => {
    const f = await registered();
    const second = authenticator();
    const add = await manageSecurity(f.user.id, f.jar.cookies, {
      action: "beginAdd",
      proof: await proof(f),
    });
    if (!add.options) throw new Error("登録オプションがない。");
    await expect(
      manageSecurity(f.user.id, cookieJar().cookies, {
        action: "finishAdd",
        response: second.register(add.options.challenge),
        name: "予備",
      }),
    ).rejects.toThrow("challenge_expired");
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "finishAdd",
      response: second.register(add.options.challenge),
      name: "予備",
    });
    const firstJar = cookieJar();
    const secondJar = cookieJar();
    const firstProof = await proof(f, firstJar);
    const secondProof = await proof(f, secondJar);
    const deleted = await Promise.allSettled([
      manageSecurity(f.user.id, firstJar.cookies, {
        action: "delete",
        id: f.key.id,
        proof: firstProof,
      }),
      manageSecurity(f.user.id, secondJar.cookies, {
        action: "delete",
        id: second.id,
        proof: secondProof,
      }),
    ]);
    expect(deleted.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await listSecurity(f.user.id)).passkeys).toHaveLength(1);
    const password = "temporary-pass";
    const [remaining] = await getDb()
      .select()
      .from(passkeys)
      .where(eq(passkeys.user_id, f.user.id));
    const key = remaining.id === f.key.id ? f.key : second;
    const start = await beginAuthentication(f.user.id);
    f.jar.values.set("__Host-gla-reauth", start.id);
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "password",
      password,
      proof: {
        response: key.authenticate(start.options.challenge, f.options.user.id),
      },
    });
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "codes",
      proof: { password },
    });
    await expect(recover(f.name, f.codes[0])).rejects.toThrow(
      "recovery_failed",
    );
  });
  it("復旧コードを続けて間違えた直後でも、未使用のコードを受け付ける", async () => {
    const f = await registered();
    for (let i = 0; i < 12; i++)
      await expect(recover(f.name, "invalid")).rejects.toThrow(
        "recovery_failed",
      );
    await expect(recover(f.name, f.codes[0])).resolves.toMatchObject({
      id: f.user.id,
    });
  });

  it("3つの登録経路で提供元の識別子から名前を付け、判別できなければブラウザー名にする", async () => {
    async function names(userId: number) {
      return (
        await getDb()
          .select()
          .from(passkeys)
          .where(eq(passkeys.user_id, userId))
      ).map((key) => key.name);
    }
    async function register(
      key: ReturnType<typeof authenticator>,
      name?: string,
    ) {
      const fixture = await begin(key);
      await publicPasskey(
        {
          action: "finishRegister",
          response: key.register(fixture.options.challenge),
          name,
        },
        fixture.jar.cookies,
      );
      const [user] = await getDb()
        .select()
        .from(users)
        .where(eq(users.user, fixture.name));
      ids.push(user.id);
      return { ...fixture, user };
    }
    const google = await register(
      authenticator("ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4"),
      "Chrome",
    );
    expect(await names(google.user.id)).toEqual([
      "Googleパスワードマネージャー",
    ]);
    const unknown = await register(authenticator(), "Firefox");
    expect(await names(unknown.user.id)).toEqual(["Firefox"]);
    const legacy = await register(authenticator());
    expect(await names(legacy.user.id)).toEqual(["このブラウザー"]);

    const reissued = await manageSecurity(google.user.id, google.jar.cookies, {
      action: "codes",
    });
    if (!("codes" in reissued) || !reissued.codes)
      throw new Error(
        "復旧コードがない。manageSecurityのcodesの戻り値を確認する。",
      );
    const [code] = reissued.codes;
    await publicPasskey(
      { action: "recover", userId: google.name, code },
      google.jar.cookies,
    );
    const start = await publicPasskey(
      { action: "beginRecovery" },
      google.jar.cookies,
    );
    if (!start.options || !("user" in start.options))
      throw new Error(
        "登録オプションがない。publicPasskeyのbeginRecoveryの戻り値を確認する。",
      );
    const onePassword = authenticator("bada5566-a7aa-401f-bd96-45619a55120d");
    await publicPasskey(
      {
        action: "finishRecovery",
        response: onePassword.register(start.options.challenge),
        name: "Edge",
      },
      google.jar.cookies,
    );
    expect(await names(google.user.id)).toEqual(["1Password"]);

    const add = await manageSecurity(unknown.user.id, unknown.jar.cookies, {
      action: "beginAdd",
    });
    if (!add.options)
      throw new Error(
        "登録オプションがない。manageSecurityのbeginAddの戻り値を確認する。",
      );
    await manageSecurity(unknown.user.id, unknown.jar.cookies, {
      action: "finishAdd",
      response: authenticator("08987058-cadc-4b81-b6e1-30de50dcbe96").register(
        add.options.challenge,
      ),
      name: "Safari",
    });
    expect((await names(unknown.user.id)).sort()).toEqual([
      "Firefox",
      "Windows Hello",
    ]);
  });
  async function loginOptions(jar = cookieJar()) {
    const login = await publicPasskey({ action: "beginLogin" }, jar.cookies);
    if (!login.options || !("rpId" in login.options))
      throw new Error(
        "認証オプションがない。publicPasskeyのbeginLoginの戻り値を確認する。",
      );
    return { jar, options: login.options };
  }
  it("同じブラウザーの各ログイン試行を期限内に一度だけ受け付ける", async () => {
    const f = await registered();
    const first = await loginOptions();
    const second = await loginOptions(first.jar);
    const finish = (challenge: string, jar = first.jar) =>
      publicPasskey(
        {
          action: "finishLogin",
          response: f.key.authenticate(challenge, f.options.user.id),
        },
        jar.cookies,
      );
    const other = await loginOptions();
    await expect(finish(first.options.challenge, other.jar)).rejects.toThrow(
      "challenge_expired",
    );
    expect(other.jar.values.has(getSessionCookieName())).toBe(false);
    const mismatched = cookieJar();
    const name = `__Host-gla-login-${first.options.challenge}`;
    mismatched.values.set(
      name,
      first.jar.values.get(`__Host-gla-login-${second.options.challenge}`)!,
    );
    await expect(finish(first.options.challenge, mismatched)).rejects.toThrow(
      "auth_failed",
    );
    expect(mismatched.values.has(getSessionCookieName())).toBe(false);
    const replay = cookieJar();
    for (const [name, value] of first.jar.values)
      replay.values.set(name, value);
    await finish(first.options.challenge);
    expect(
      await verifySessionToken(
        first.jar.values.get(getSessionCookieName())!,
        getSessionGeneration,
      ),
    ).toBe(f.user.id);
    await expect(finish(first.options.challenge, replay)).rejects.toThrow(
      "challenge_expired",
    );
    expect(replay.values.has(getSessionCookieName())).toBe(false);
    await finish(second.options.challenge);

    const expired = await loginOptions();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 300_001);
      await expect(
        finish(expired.options.challenge, expired.jar),
      ).rejects.toThrow("challenge_expired");
      expect(expired.jar.values.has(getSessionCookieName())).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  async function signedIn(
    f: Awaited<ReturnType<typeof registered>>,
    jar = cookieJar(),
  ) {
    const token = await createSessionToken(
      f.user.id,
      f.user.session_generation,
    );
    jar.values.set(getSessionCookieName(), token);
    return { jar, sessionId: sessionIdOf(token) };
  }
  async function granted(f: Awaited<ReturnType<typeof registered>>) {
    const session = await signedIn(f);
    await issueAutoAddGrant(
      session.jar.cookies,
      f.user.id,
      f.user.session_generation,
      session.sessionId,
    );
    return session;
  }
  async function beginAutoAdd(
    f: Awaited<ReturnType<typeof registered>>,
    jar: ReturnType<typeof cookieJar>,
  ) {
    const begin = await manageSecurity(f.user.id, jar.cookies, {
      action: "beginAutoAdd",
    });
    if (!("options" in begin) || !begin.options)
      throw new Error(
        "登録オプションがない。manageSecurityのbeginAutoAddの戻り値を確認する。",
      );
    return begin.options;
  }
  it("未ログインのログインで未登録の資格情報だけをunknown_credentialとし、他の失敗はauth_failedのままにする", async () => {
    const f = await registered();
    const other = await registered();
    const stranger = authenticator();
    const handle = f.options.user.id;

    const unknown = await loginOptions();
    await expect(
      publicPasskey(
        {
          action: "finishLogin",
          response: stranger.authenticate(unknown.options.challenge, handle),
        },
        unknown.jar.cookies,
      ),
    ).rejects.toThrow("unknown_credential");

    const forged = await loginOptions();
    const response = f.key.authenticate(forged.options.challenge, handle);
    response.response.signature = stranger.authenticate(
      forged.options.challenge,
      handle,
    ).response.signature;
    await expect(
      publicPasskey({ action: "finishLogin", response }, forged.jar.cookies),
    ).rejects.toThrow("auth_failed");

    const foreign = await loginOptions();
    await expect(
      publicPasskey(
        {
          action: "finishLogin",
          response: f.key.authenticate(
            foreign.options.challenge,
            other.options.user.id,
          ),
        },
        foreign.jar.cookies,
      ),
    ).rejects.toThrow("auth_failed");

    const start = await beginAuthentication(f.user.id);
    f.jar.values.set("__Host-gla-reauth", start.id);
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "codes",
        proof: {
          response: stranger.authenticate(start.options.challenge, handle),
        },
      }),
    ).rejects.toThrow("auth_failed");
  });
  it("削除と復旧は、無効にした資格情報だけをRP IDと共に返す", async () => {
    const f = await registered();
    const second = authenticator();
    const add = await manageSecurity(f.user.id, f.jar.cookies, {
      action: "beginAdd",
      proof: await proof(f),
    });
    if (!add.options)
      throw new Error(
        "登録オプションがない。manageSecurityのbeginAddの戻り値を確認する。",
      );
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "finishAdd",
      response: second.register(add.options.challenge),
      name: "予備",
    });
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "delete",
        id: second.id,
        proof: await proof(f),
      }),
    ).resolves.toEqual({
      success: true,
      removed: { rpID: "example.test", credentialIds: [second.id] },
    });
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "delete",
        id: second.id,
        proof: await proof(f),
      }),
    ).resolves.toEqual({ success: true });

    await publicPasskey(
      { action: "recover", userId: f.name, code: f.codes[0] },
      f.jar.cookies,
    );
    const start = await publicPasskey(
      { action: "beginRecovery" },
      f.jar.cookies,
    );
    if (!start.options || !("user" in start.options))
      throw new Error(
        "登録オプションがない。publicPasskeyのbeginRecoveryの戻り値を確認する。",
      );
    await expect(
      publicPasskey(
        {
          action: "finishRecovery",
          response: authenticator().register(start.options.challenge),
        },
        f.jar.cookies,
      ),
    ).resolves.toMatchObject({
      removed: { rpID: "example.test", credentialIds: [f.key.id] },
    });
  });
  it("RP未設定でもパスワード確認でパスキーを削除でき、対象不在でも成功する", async () => {
    const f = await registered();
    const password = "delete-without-rp";
    await manageSecurity(f.user.id, f.jar.cookies, {
      action: "password",
      password,
      proof: await proof(f),
    });
    const env = getEnv();
    vi.mocked(getEnv).mockReturnValue({
      ...env,
      WEBAUTHN_RP_ID: undefined,
      WEBAUTHN_ORIGINS: undefined,
    });
    try {
      const remove = () =>
        manageSecurity(f.user.id, f.jar.cookies, {
          action: "delete",
          id: f.key.id,
          proof: { password },
        });
      await expect(remove()).resolves.toEqual({ success: true });
      expect((await listSecurity(f.user.id)).passkeys).toEqual([]);
      await expect(remove()).resolves.toEqual({ success: true });
    } finally {
      vi.mocked(getEnv).mockReturnValue(env);
    }
  });
  it("自動作成の用途だけUP・UVの無い登録を受理し、他の登録・ログイン・再認証では拒否する", async () => {
    const f = await registered();
    const handle = f.options.user.id;
    const session = await granted(f);
    const options = await beginAutoAdd(f, session.jar);
    expect(options.authenticatorSelection?.userVerification).toBe("preferred");
    expect(options.excludeCredentials?.map((key) => key.id)).toEqual([
      f.key.id,
    ]);
    const created = authenticator();
    const send = vi.mocked(sendEvent);
    send.mockClear();
    await expect(
      security.manage(
        { userId: f.user.id, cookies: session.jar.cookies },
        {
          action: "finishAutoAdd",
          response: created.register(
            options.challenge,
            undefined,
            undefined,
            ATTESTED,
          ),
          name: "Chrome",
        },
      ),
    ).resolves.toEqual({ success: true });
    expect(send.mock.calls).toEqual([
      [f.user.id, SSE_EVENTS.passkeysUpdated, undefined],
    ]);
    expect(
      (await listSecurity(f.user.id)).passkeys.map((key) => key.id).sort(),
    ).toEqual([f.key.id, created.id].sort());
    await expect(beginAutoAdd(f, session.jar)).rejects.toThrow(
      "challenge_expired",
    );

    const add = await manageSecurity(f.user.id, f.jar.cookies, {
      action: "beginAdd",
      proof: await proof(f),
    });
    if (!add.options)
      throw new Error(
        "登録オプションがない。manageSecurityのbeginAddの戻り値を確認する。",
      );
    expect(add.options.authenticatorSelection?.userVerification).toBe(
      "required",
    );
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "finishAdd",
        response: authenticator().register(
          add.options.challenge,
          undefined,
          undefined,
          ATTESTED,
        ),
        name: "予備",
      }),
    ).rejects.toThrow("auth_failed");

    const fresh = await begin();
    await expect(
      publicPasskey(
        {
          action: "finishRegister",
          response: fresh.key.register(
            fresh.options.challenge,
            undefined,
            undefined,
            USER_PRESENT | ATTESTED,
          ),
        },
        fresh.jar.cookies,
      ),
    ).rejects.toThrow("auth_failed");

    await publicPasskey(
      { action: "recover", userId: f.name, code: f.codes[0] },
      f.jar.cookies,
    );
    const recovery = await publicPasskey(
      { action: "beginRecovery" },
      f.jar.cookies,
    );
    if (!recovery.options || !("user" in recovery.options))
      throw new Error(
        "登録オプションがない。publicPasskeyのbeginRecoveryの戻り値を確認する。",
      );
    await expect(
      publicPasskey(
        {
          action: "finishRecovery",
          response: authenticator().register(
            recovery.options.challenge,
            undefined,
            undefined,
            ATTESTED,
          ),
        },
        f.jar.cookies,
      ),
    ).rejects.toThrow("auth_failed");

    const login = await loginOptions();
    await expect(
      publicPasskey(
        {
          action: "finishLogin",
          response: created.authenticate(
            login.options.challenge,
            handle,
            undefined,
            undefined,
            USER_PRESENT,
          ),
        },
        login.jar.cookies,
      ),
    ).rejects.toThrow("auth_failed");
    const reauth = await beginAuthentication(f.user.id);
    f.jar.values.set("__Host-gla-reauth", reauth.id);
    await expect(
      manageSecurity(f.user.id, f.jar.cookies, {
        action: "codes",
        proof: {
          response: created.authenticate(
            reauth.options.challenge,
            handle,
            undefined,
            undefined,
            0,
          ),
        },
      }),
    ).rejects.toThrow("auth_failed");
  });
  it("自動作成の許可は発行したセッションで一度だけ、期限と世代と再認証の期限の内でだけ使える", async () => {
    const f = await registered();
    const other = await registered();
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Math.floor(Date.now() / 1000) * 1000;
    vi.setSystemTime(start);
    try {
      const noGrant = await signedIn(f);
      await expect(beginAutoAdd(f, noGrant.jar)).rejects.toThrow(
        "challenge_expired",
      );

      const issuer = await granted(f);
      const sibling = await signedIn(f);
      expect(sibling.sessionId).not.toBe(issuer.sessionId);
      sibling.jar.values.set(
        "__Host-gla-auto-add-grant",
        issuer.jar.values.get("__Host-gla-auto-add-grant")!,
      );
      await expect(beginAutoAdd(f, sibling.jar)).rejects.toThrow("auth_failed");
      const options = await beginAutoAdd(f, issuer.jar);
      sibling.jar.values.set(
        "__Host-gla-auto-add",
        issuer.jar.values.get("__Host-gla-auto-add")!,
      );
      const created = authenticator();
      await expect(
        manageSecurity(f.user.id, sibling.jar.cookies, {
          action: "finishAutoAdd",
          response: created.register(options.challenge),
          name: "Chrome",
        }),
      ).rejects.toThrow("auth_failed");
      await manageSecurity(f.user.id, issuer.jar.cookies, {
        action: "finishAutoAdd",
        response: created.register(options.challenge),
        name: "Chrome",
      });

      const foreign = await granted(other);
      const own = await signedIn(f);
      own.jar.values.set(
        "__Host-gla-auto-add-grant",
        foreign.jar.values.get("__Host-gla-auto-add-grant")!,
      );
      await expect(beginAutoAdd(f, own.jar)).rejects.toThrow(
        "challenge_expired",
      );

      const stale = await signedIn(f);
      await issueAutoAddGrant(
        stale.jar.cookies,
        f.user.id,
        f.user.session_generation + 1,
        stale.sessionId,
      );
      await expect(beginAutoAdd(f, stale.jar)).rejects.toThrow("auth_failed");

      const expired = await granted(f);
      vi.setSystemTime(start + 300_001);
      await expect(beginAutoAdd(f, expired.jar)).rejects.toThrow(
        "challenge_expired",
      );

      vi.setSystemTime(start);
      const late = await granted(f);
      vi.setSystemTime(start + 900_001);
      await expect(beginAutoAdd(f, late.jar)).rejects.toThrow("auth_failed");
    } finally {
      vi.useRealTimers();
    }
  });
  it("パスキーでのログインでは自動作成の許可を発行しない", async () => {
    const f = await registered();
    const login = await loginOptions();
    await publicPasskey(
      {
        action: "finishLogin",
        response: f.key.authenticate(
          login.options.challenge,
          f.options.user.id,
        ),
      },
      login.jar.cookies,
    );
    expect(login.jar.values.has("__Host-gla-auto-add-grant")).toBe(false);
    expect(login.jar.values.has("__Host-gla-auto-passkey")).toBe(false);
    expect(
      await getDb()
        .select()
        .from(authChallenges)
        .where(
          and(
            eq(authChallenges.user_id, f.user.id),
            eq(authChallenges.purpose, "auto-add-grant"),
          ),
        ),
    ).toHaveLength(0);
  });
});
