import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { and, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { Cookies } from "@sveltejs/kit";
import type { PublicPasskeySchema } from "#lib/passkey-schemas.ts";
import { getDb } from "../db";
import { users, passkeys, recoveryCodes } from "../schema";
import { ApiError } from "../api-errors";
import { insertUser } from "./auth";
import {
  consumeChallenge,
  lockUser,
  recoveryDigest,
  replaceRecoveryCodes,
  rpConfig,
} from "./passkey-common";
import {
  authenticate,
  beginAuthentication,
  beginRegistration,
  insertPasskey,
  verifiedRegistration,
} from "./passkey-webauthn";
import { passkeyName } from "../passkey-providers";
import {
  clearRecoveryCookie,
  getAttempt,
  readRecoveryCookie,
  setAttempt,
  setRecoveryCookie,
} from "../passkey-cookies";
import { createSessionToken, setSessionCookie } from "../session";

const UNKNOWN_BROWSER_NAME = "このブラウザー";

function loginAttemptName(challenge: string) {
  return `login-${challenge}`;
}

function loginChallenge(clientDataJSON: string) {
  // pyfltr: allow-comment — 未検証のchallengeはCookieの選択だけに使い、署名と照合する期待値はDBから取る。
  let challenge: unknown;
  try {
    challenge = decodeClientDataJSON(clientDataJSON)?.challenge;
  } catch {
    throw new ApiError("auth_failed");
  }
  if (
    typeof challenge !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(challenge)
  )
    throw new ApiError("auth_failed");
  return challenge;
}

export async function publicPasskey(
  input: z.infer<typeof PublicPasskeySchema>,
  cookies: Cookies,
  onPasskeysChanged?: (userId: number) => void,
) {
  if (input.action === "beginLogin") {
    const result = await beginAuthentication();
    setAttempt(cookies, loginAttemptName(result.options.challenge), result.id);
    return { options: result.options };
  }
  if (input.action === "beginRegister") {
    const existing = await getDb()
      .select()
      .from(users)
      .where(eq(users.user, input.userId));
    if (existing.length) throw new ApiError("user_id_conflict");
    const result = await beginRegistration("register", input.userId);
    setAttempt(cookies, "register", result.id);
    return { options: result.options };
  }
  if (input.action === "recover") {
    const user = await recover(input.userId, input.code);
    await setRecoveryCookie(
      cookies,
      user.id,
      user.session_generation,
      user.codeId,
    );
    return { recovery: true };
  }
  if (input.action === "beginRecovery") {
    const recovery = await readRecoveryCookie(cookies);
    const [row] = await getDb()
      .select({ user: users })
      .from(users)
      .innerJoin(recoveryCodes, eq(recoveryCodes.user_id, users.id))
      .where(
        and(
          eq(users.id, recovery.id),
          eq(recoveryCodes.id, recovery.codeId),
          isNull(recoveryCodes.used),
        ),
      );
    const user = row?.user;
    if (!user || user.session_generation !== recovery.generation)
      throw new ApiError("recovery_session_expired");
    const result = await beginRegistration("recover-register", user.user, user);
    setAttempt(cookies, "recover-register", result.id);
    return { options: result.options };
  }
  const result = await getDb().transaction(async (tx) => {
    if (input.action === "finishLogin") {
      const challenge = loginChallenge(input.response.response.clientDataJSON);
      const user = await authenticate(
        tx,
        getAttempt(cookies, loginAttemptName(challenge)),
        input.response,
      );
      await tx
        .update(users)
        .set({ last_login: new Date() })
        .where(eq(users.id, user.id));
      return { id: user.id, generation: user.session_generation };
    }
    if (input.action === "finishRegister") {
      const challenge = await consumeChallenge(
        tx,
        getAttempt(cookies, "register"),
        "register",
      );
      const { credential, aaguid } = await verifiedRegistration(
        challenge,
        input.response,
      );
      const id = await insertUser(tx, {
        user: challenge.user_name!,
        webauthn_handle: challenge.handle,
        joined: new Date(),
        last_login: new Date(),
      });
      await insertPasskey(
        tx,
        id,
        credential,
        passkeyName(aaguid, input.name ?? UNKNOWN_BROWSER_NAME),
      );
      return { id, generation: 0, codes: await replaceRecoveryCodes(tx, id) };
    }
    const recovery = await readRecoveryCookie(cookies);
    const user = await lockUser(tx, recovery.id);
    if (user.session_generation !== recovery.generation)
      throw new ApiError("recovery_session_expired");
    const [used] = await tx
      .update(recoveryCodes)
      .set({ used: new Date() })
      .where(
        and(
          eq(recoveryCodes.id, recovery.codeId),
          eq(recoveryCodes.user_id, user.id),
          isNull(recoveryCodes.used),
        ),
      );
    if (used.affectedRows !== 1) throw new ApiError("recovery_session_expired");
    const challenge = await consumeChallenge(
      tx,
      getAttempt(cookies, "recover-register"),
      "recover-register",
      user.id,
    );
    if (challenge.generation !== user.session_generation)
      throw new ApiError("auth_failed");
    const { credential, aaguid } = await verifiedRegistration(
      challenge,
      input.response,
    );
    const removed = await tx
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(eq(passkeys.user_id, user.id));
    await tx.delete(passkeys).where(eq(passkeys.user_id, user.id));
    await insertPasskey(
      tx,
      user.id,
      credential,
      passkeyName(aaguid, input.name ?? UNKNOWN_BROWSER_NAME),
    );
    await tx
      .update(users)
      .set({
        webauthn_handle: challenge.handle,
        session_generation: user.session_generation + 1,
        last_login: new Date(),
      })
      .where(eq(users.id, user.id));
    return {
      id: user.id,
      generation: user.session_generation + 1,
      codes: await replaceRecoveryCodes(tx, user.id),
      removedCredentialIds: removed.map((key) => key.id),
    };
  });
  if (input.action === "finishRegister" || input.action === "finishRecovery")
    onPasskeysChanged?.(result.id);
  setSessionCookie(
    cookies,
    await createSessionToken(result.id, result.generation),
  );
  if (input.action === "finishRecovery") clearRecoveryCookie(cookies);
  return {
    success: true,
    codes: "codes" in result ? result.codes : undefined,
    removed:
      "removedCredentialIds" in result && result.removedCredentialIds
        ? { rpID: rpConfig().rpID, credentialIds: result.removedCredentialIds }
        : undefined,
  };
}

export async function recover(userName: string, code: string) {
  const [result] = await getDb()
    .select({
      id: users.id,
      session_generation: users.session_generation,
      codeId: recoveryCodes.id,
    })
    .from(users)
    .innerJoin(recoveryCodes, eq(recoveryCodes.user_id, users.id))
    .where(
      and(
        eq(users.user, userName),
        eq(recoveryCodes.digest, recoveryDigest(code)),
        isNull(recoveryCodes.used),
      ),
    );
  if (!result) throw new ApiError("recovery_failed");
  return result;
}
