import { json } from "@sveltejs/kit";
import {
  RESTART_AUTHORIZATION,
  errorResponse,
} from "#lib/server/mcp/oauth-response.ts";
import { authenticateClient } from "#lib/server/mcp/client-auth.ts";
import { OAUTH_GRANTS } from "#lib/server/mcp/oauth-config.ts";
import { consumeAuthorizationCode } from "#lib/server/mcp/store.ts";
import {
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
  newRefreshFamily,
  verifyPkce,
  verifyRefreshToken,
  ACCESS_TOKEN_TTL_SECONDS,
} from "#lib/server/mcp/oauth.ts";
import {
  getSessionGeneration,
  recordRefreshToken,
  rotateRefreshToken,
} from "#lib/server/mcp/refresh-tokens.ts";
import type { RequestHandler } from "./$types";

async function handleAuthorizationCode(
  request: Request,
  form: FormData,
): Promise<Response> {
  const credentials = await authenticateClient(request, form);
  if (credentials instanceof Response) return credentials;
  const code = form.get("code");
  const redirectUri = form.get("redirect_uri");
  const codeVerifier = form.get("code_verifier");
  if (
    typeof code !== "string" ||
    typeof redirectUri !== "string" ||
    typeof codeVerifier !== "string"
  ) {
    return errorResponse("invalid_request", {
      reason: "code, redirect_uri and code_verifier are required.",
      nextAction: "Send all three form fields and retry the token request.",
    });
  }

  const record = consumeAuthorizationCode(code);
  if (!record)
    return errorResponse("invalid_grant", {
      reason: "The authorization code is unknown, already used, or expired.",
      nextAction: RESTART_AUTHORIZATION,
    });
  if (record.client_id !== credentials.clientId) {
    return errorResponse("invalid_grant", {
      reason: "The authorization code was issued to a different client.",
      nextAction: `Exchange the code with the client_id that requested it. ${RESTART_AUTHORIZATION}`,
    });
  }
  if (record.redirect_uri !== redirectUri) {
    return errorResponse("invalid_grant", {
      reason: "redirect_uri does not match the authorization request.",
      nextAction:
        "Start a new authorization request and use the same redirect_uri for the token exchange.",
    });
  }
  if (
    !verifyPkce(
      codeVerifier,
      record.code_challenge,
      record.code_challenge_method,
    )
  ) {
    return errorResponse("invalid_grant", {
      reason: "PKCE verification failed.",
      nextAction: `Send the code_verifier that produced the code_challenge. ${RESTART_AUTHORIZATION}`,
    });
  }
  const generation = await getSessionGeneration(record.user_id);
  if (generation === null)
    return errorResponse("invalid_grant", {
      reason: "The user who approved the authorization no longer exists.",
      nextAction: RESTART_AUTHORIZATION,
    });
  const grant = {
    userId: record.user_id,
    clientId: credentials.clientId,
    scope: record.scope,
    generation,
  };
  const family = newRefreshFamily();
  const refreshToken = await createRefreshToken({ ...grant, ...family });
  await recordRefreshToken({
    tokenHash: hashRefreshToken(refreshToken),
    familyId: family.familyId,
    userId: grant.userId,
    expiresAt: new Date(family.expiresAt * 1000),
  });
  return json({
    access_token: await createAccessToken(grant),
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: record.scope,
  });
}

async function handleRefreshToken(
  request: Request,
  form: FormData,
): Promise<Response> {
  const credentials = await authenticateClient(request, form);
  if (credentials instanceof Response) return credentials;
  const refreshToken = form.get("refresh_token");
  if (typeof refreshToken !== "string") {
    return errorResponse("invalid_request", {
      reason: "refresh_token is required.",
      nextAction: "Send the refresh_token form field and retry the request.",
    });
  }

  const payload = await verifyRefreshToken(refreshToken);
  if (!payload)
    return errorResponse("invalid_grant", {
      reason:
        "The refresh token is invalid, expired, or revoked by an account session reset.",
      nextAction: RESTART_AUTHORIZATION,
    });
  if (payload.clientId !== credentials.clientId) {
    return errorResponse("invalid_grant", {
      reason: "The refresh token was issued to a different client.",
      nextAction: `Send the refresh token with the client_id that obtained it. ${RESTART_AUTHORIZATION}`,
    });
  }
  const generation =
    payload.rotation.kind === "current"
      ? payload.rotation.generation
      : await getSessionGeneration(payload.userId);
  if (generation === null)
    return errorResponse("invalid_grant", {
      reason: "The user who approved the authorization no longer exists.",
      nextAction: RESTART_AUTHORIZATION,
    });
  const grant = {
    userId: payload.userId,
    clientId: payload.clientId,
    scope: payload.scope,
    generation,
  };
  const familyId =
    payload.rotation.kind === "current"
      ? payload.rotation.familyId
      : newRefreshFamily().familyId;
  const nextRefreshToken = await createRefreshToken({
    ...grant,
    familyId,
    expiresAt: payload.expiresAt,
  });
  const expiresAt = new Date(payload.expiresAt * 1000);
  const rotation = await rotateRefreshToken({
    tokenHash: hashRefreshToken(refreshToken),
    legacy:
      payload.rotation.kind === "legacy"
        ? { userId: payload.userId, expiresAt }
        : undefined,
    next: {
      tokenHash: hashRefreshToken(nextRefreshToken),
      familyId,
      userId: payload.userId,
      expiresAt,
    },
  });
  if (rotation !== "rotated")
    return errorResponse("invalid_grant", {
      reason:
        rotation === "reused"
          ? "The refresh token was already used. Tokens issued from it are revoked."
          : "The refresh token has been revoked.",
      nextAction: RESTART_AUTHORIZATION,
    });
  return json({
    access_token: await createAccessToken(grant),
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: nextRefreshToken,
    scope: payload.scope,
  });
}

export const POST: RequestHandler = async ({ request }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse("invalid_request", {
      reason: "The request body could not be parsed as a form.",
      nextAction:
        "Send application/x-www-form-urlencoded parameters and retry the request.",
    });
  }
  const grantType = form.get("grant_type");
  if (grantType === OAUTH_GRANTS.authorizationCode) {
    return handleAuthorizationCode(request, form);
  }
  if (grantType === OAUTH_GRANTS.refreshToken) {
    return handleRefreshToken(request, form);
  }
  return errorResponse("unsupported_grant_type", {
    reason: "The grant_type is not supported.",
    nextAction: `Send grant_type=${OAUTH_GRANTS.authorizationCode} or grant_type=${OAUTH_GRANTS.refreshToken}.`,
  });
};
