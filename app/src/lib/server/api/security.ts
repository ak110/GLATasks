import {
  createSessionToken,
  setSessionCookie,
  getRecentAuthenticationUntil,
  getRequestSessionId,
} from "../session";
import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import type { Cookies } from "@sveltejs/kit";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import type { z } from "zod";
import type {
  ManageSecuritySchema,
  AuthProofSchema,
} from "#lib/passkey-schemas.ts";
import { getDb } from "../db";
import { getEnv } from "../env";
import { passkeys, users } from "../schema";
import { ApiError } from "../api-errors";
import {
  consumeChallenge,
  lockUser,
  randomToken,
  recoveryDigest,
  replaceRecoveryCodes,
  saveChallenge,
  storeRecoveryDigests,
} from "./passkey-common";
import type { AuthTransaction, AuthUser, Challenge } from "./passkey-common";
import {
  authenticate,
  beginRegistration,
  insertPasskey,
  verifiedRegistration,
} from "./passkey-webauthn";
import { passkeyName } from "../passkey-providers";
import { getAttempt, setAttempt, setAutoAddFlag } from "../passkey-cookies";

const AUTO_ADD_GRANT = "auto-add-grant";

export async function issueAutoAddGrant(
  cookies: Cookies,
  userId: number,
  generation: number,
  sessionId: string,
) {
  const id = await saveChallenge({
    purpose: AUTO_ADD_GRANT,
    user_id: userId,
    generation,
    challenge: randomToken(),
    data: JSON.stringify({ session: sessionId }),
  });
  setAttempt(cookies, AUTO_ADD_GRANT, id);
  setAutoAddFlag(cookies);
}

function sessionOf(challenge: Challenge): unknown {
  return (JSON.parse(challenge.data) as { session?: unknown }).session;
}

async function requireSameSession(
  cookies: Cookies,
  user: AuthUser,
  challenge: Challenge,
) {
  const session = await getRequestSessionId(cookies);
  if (
    !session ||
    challenge.generation !== user.session_generation ||
    sessionOf(challenge) !== session
  )
    throw new ApiError("auth_failed");
  return session;
}

async function saveRegistration(
  tx: AuthTransaction,
  user: AuthUser,
  challenge: Challenge,
  input: { response: RegistrationResponseJSON; name: string },
) {
  const { credential, aaguid } = await verifiedRegistration(
    challenge,
    input.response,
  );
  if (user.webauthn_handle && user.webauthn_handle !== challenge.handle)
    throw new ApiError("challenge_expired");
  await tx
    .update(users)
    .set({ webauthn_handle: challenge.handle })
    .where(eq(users.id, user.id));
  await insertPasskey(tx, user.id, credential, passkeyName(aaguid, input.name));
}

export async function listSecurity(userId: number, cookies?: Cookies) {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!user) throw new ApiError("auth_failed");
  const keys = await getDb()
    .select()
    .from(passkeys)
    .where(eq(passkeys.user_id, userId));
  return {
    authenticatedUntil: cookies
      ? await getRecentAuthenticationUntil(
          cookies,
          userId,
          user.session_generation,
        )
      : 0,
    passwordEnabled: user.pass_hash !== null,
    passkeys: keys.map((key) => ({
      id: key.id,
      name: key.name,
      created: key.created.toISOString(),
      lastUsed: key.last_used?.toISOString() ?? null,
    })),
  };
}

async function reauthenticate(
  tx: AuthTransaction,
  user: AuthUser,
  cookies: Cookies,
  proof: z.infer<typeof AuthProofSchema> | undefined,
) {
  if (proof === undefined) {
    if (
      await getRecentAuthenticationUntil(
        cookies,
        user.id,
        user.session_generation,
      )
    )
      return;
    throw new ApiError("auth_failed");
  }
  if ("password" in proof) {
    if (
      !user.pass_hash ||
      !(await bcrypt.compare(proof.password, user.pass_hash))
    )
      throw new ApiError("auth_failed");
  } else {
    await authenticate(tx, getAttempt(cookies, "reauth"), proof.response, user);
  }
  setSessionCookie(
    cookies,
    await createSessionToken(user.id, user.session_generation),
  );
}

export async function manageSecurity(
  userId: number,
  cookies: Cookies,
  input: z.infer<typeof ManageSecuritySchema>,
  onPasskeysChanged?: () => void,
) {
  let passkeysChanged = false;
  const result = await getDb().transaction(
    async (tx) => {
      const user = await lockUser(tx, userId);
      if (input.action === "rename") {
        const ownedKey = and(
          eq(passkeys.id, input.id),
          eq(passkeys.user_id, userId),
        );
        const [key] = await tx
          .select({ name: passkeys.name })
          .from(passkeys)
          .where(ownedKey);
        if (!key || key.name === input.name) return { success: true };
        await tx.update(passkeys).set({ name: input.name }).where(ownedKey);
        passkeysChanged = true;
        return { success: true };
      }
      if (input.action === "finishAdd") {
        const challenge = await consumeChallenge(
          tx,
          getAttempt(cookies, "add"),
          "add",
          userId,
        );
        if (challenge.generation !== user.session_generation)
          throw new ApiError("auth_failed");
        await saveRegistration(tx, user, challenge, input);
        passkeysChanged = true;
        return { success: true };
      }
      if (input.action === "beginAutoAdd") {
        if (
          !(await getRecentAuthenticationUntil(
            cookies,
            userId,
            user.session_generation,
          ))
        )
          throw new ApiError("auth_failed");
        const grant = await consumeChallenge(
          tx,
          getAttempt(cookies, AUTO_ADD_GRANT),
          AUTO_ADD_GRANT,
          userId,
        );
        const session = await requireSameSession(cookies, user, grant);
        const result = await beginRegistration(
          "auto-add",
          user.user,
          user,
          tx,
          JSON.stringify({ session }),
        );
        setAttempt(cookies, "auto-add", result.id);
        return { options: result.options };
      }
      if (input.action === "finishAutoAdd") {
        const challenge = await consumeChallenge(
          tx,
          getAttempt(cookies, "auto-add"),
          "auto-add",
          userId,
        );
        await requireSameSession(cookies, user, challenge);
        await saveRegistration(tx, user, challenge, input);
        passkeysChanged = true;
        return { success: true };
      }
      if (input.action === "confirmDisable") {
        if (input.attemptId !== getAttempt(cookies, "disable"))
          throw new ApiError("challenge_expired");
        const challenge = await consumeChallenge(
          tx,
          getAttempt(cookies, "disable"),
          "disable",
          userId,
        );
        if (challenge.generation !== user.session_generation)
          throw new ApiError("auth_failed");
        const keys = await tx
          .select()
          .from(passkeys)
          .where(eq(passkeys.user_id, userId));
        if (!keys.length) throw new ApiError("last_passkey");
        const digests: string[] = JSON.parse(challenge.data);
        await storeRecoveryDigests(tx, userId, digests);
        await tx
          .update(users)
          .set({ pass_hash: null })
          .where(eq(users.id, userId));
        return { success: true };
      }
      await reauthenticate(tx, user, cookies, input.proof);
      if (input.action === "beginAdd") {
        const result = await beginRegistration("add", user.user, user, tx);
        setAttempt(cookies, "add", result.id);
        return { options: result.options };
      }
      if (input.action === "delete") {
        const keys = await tx
          .select()
          .from(passkeys)
          .where(eq(passkeys.user_id, userId));
        if (!user.pass_hash && keys.length === 1 && keys[0].id === input.id)
          throw new ApiError("last_passkey");
        const [deleted] = await tx
          .delete(passkeys)
          .where(and(eq(passkeys.id, input.id), eq(passkeys.user_id, userId)));
        passkeysChanged = deleted.affectedRows === 1;
        const rpID = getEnv().WEBAUTHN_RP_ID;
        return passkeysChanged && rpID
          ? { success: true, removed: { rpID, credentialIds: [input.id] } }
          : { success: true };
      }
      if (input.action === "password") {
        await tx
          .update(users)
          .set({ pass_hash: await bcrypt.hash(input.password, 10) })
          .where(eq(users.id, userId));
        return { success: true };
      }
      if (input.action === "codes")
        return { codes: await replaceRecoveryCodes(tx, userId) };
      const codes = Array.from({ length: 10 }, () =>
        randomToken().slice(0, 32),
      );
      const id = await saveChallenge(
        {
          purpose: "disable",
          user_id: userId,
          generation: user.session_generation,
          challenge: randomToken(),
          data: JSON.stringify(codes.map(recoveryDigest)),
        },
        tx,
      );
      setAttempt(cookies, "disable", id);
      return { codes, attemptId: id };
    },
    { isolationLevel: "read committed" },
  );
  if (passkeysChanged) onPasskeysChanged?.();
  return result;
}
