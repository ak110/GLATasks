import { createHash, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { getSecret } from "../jwt-key";
import { getSessionGeneration } from "./refresh-tokens";

const ACCESS_AUDIENCE = "glatasks-mcp";
const REFRESH_AUDIENCE = "glatasks-mcp-refresh";

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface AccessTokenPayload {
  userId: number;
  clientId: string;
  scope: string;
  expiresAt: number;
}

export async function createAccessToken(params: {
  userId: number;
  clientId: string;
  scope: string;
  generation: number;
}): Promise<string> {
  return new SignJWT({
    sub: String(params.userId),
    client_id: params.clientId,
    scope: params.scope,
    gen: params.generation,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setAudience(ACCESS_AUDIENCE)
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(getSecret());
}

export async function verifyAccessToken(
  token: string,
): Promise<AccessTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), {
      audience: ACCESS_AUDIENCE,
    });
    const userId = payload.sub ? parseInt(payload.sub, 10) : NaN;
    if (!Number.isFinite(userId)) return null;
    const clientId =
      typeof payload.client_id === "string" ? payload.client_id : "";
    const scope = typeof payload.scope === "string" ? payload.scope : "";
    if (!clientId) return null;
    if (!(await isCurrentGeneration(userId, payload))) return null;
    return {
      userId,
      clientId,
      scope,
      expiresAt: payload.exp ?? 0,
    };
  } catch {
    return null;
  }
}

export interface RefreshTokenClaims {
  userId: number;
  clientId: string;
  scope: string;
  generation: number;
  familyId: string;
  expiresAt: number;
}

export function newRefreshFamily(): { familyId: string; expiresAt: number } {
  return {
    familyId: randomUUID(),
    expiresAt: Math.floor(Date.now() / 1000) + REFRESH_TOKEN_TTL_SECONDS,
  };
}

export async function createRefreshToken(
  claims: RefreshTokenClaims,
): Promise<string> {
  return new SignJWT({
    sub: String(claims.userId),
    client_id: claims.clientId,
    scope: claims.scope,
    gen: claims.generation,
    fam: claims.familyId,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setJti(randomUUID())
    .setAudience(REFRESH_AUDIENCE)
    .setExpirationTime(claims.expiresAt)
    .sign(getSecret());
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface RefreshTokenPayload {
  userId: number;
  clientId: string;
  scope: string;
  expiresAt: number;
  rotation:
    | { kind: "current"; generation: number; familyId: string }
    | { kind: "legacy" };
}

export async function verifyRefreshToken(
  token: string,
): Promise<RefreshTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), {
      audience: REFRESH_AUDIENCE,
    });
    const userId = payload.sub ? parseInt(payload.sub, 10) : NaN;
    if (!Number.isFinite(userId)) return null;
    const clientId =
      typeof payload.client_id === "string" ? payload.client_id : "";
    const scope = typeof payload.scope === "string" ? payload.scope : "";
    if (!clientId || payload.exp === undefined) return null;
    const base = { userId, clientId, scope, expiresAt: payload.exp };
    if (payload.jti === undefined)
      return { ...base, rotation: { kind: "legacy" } };
    if (typeof payload.fam !== "string" || typeof payload.gen !== "number")
      return null;
    if (!(await isCurrentGeneration(userId, payload))) return null;
    return {
      ...base,
      rotation: {
        kind: "current",
        generation: payload.gen,
        familyId: payload.fam,
      },
    };
  } catch {
    return null;
  }
}

async function isCurrentGeneration(
  userId: number,
  payload: JWTPayload,
): Promise<boolean> {
  // pyfltr: allow-comment — 世代を持たない旧形式のアクセストークンは期限（1時間）まで受け付ける。
  if (payload.gen === undefined) return true;
  return payload.gen === (await getSessionGeneration(userId));
}

export function verifyPkce(
  verifier: string,
  challenge: string,
  method: string,
): boolean {
  if (method !== "S256") return false;
  const encoded = createHash("sha256").update(verifier).digest("base64url");
  return encoded === challenge;
}
