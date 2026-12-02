import { json } from "@sveltejs/kit";
import { errorResponse } from "#lib/server/mcp/oauth-response.ts";
import {
  OAUTH_GRANT_TYPES,
  OAUTH_RESPONSE_TYPES,
} from "#lib/server/mcp/oauth-config.ts";
import crypto from "node:crypto";
import { z } from "zod";
import {
  registerClient,
  RegistrationCapacityError,
} from "#lib/server/mcp/store.ts";
import { processState } from "#lib/server/process-state.ts";
import type { RequestHandler } from "./$types";

const RegisterRequestSchema = z.object({
  redirect_uris: z.array(z.string().url()).min(1),
  token_endpoint_auth_method: z.string().default("client_secret_basic"),
  grant_types: z.array(z.string()).default(OAUTH_GRANT_TYPES),
  response_types: z.array(z.string()).default(OAUTH_RESPONSE_TYPES),
  client_name: z.string().optional(),
  scope: z.string().optional(),
});

const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 60_000;

const admission = processState("oauth.registrationAdmission", () => ({
  attempts: [] as number[],
  active: 0,
}));

class RegistrationBodyTooLarge extends Error {}

async function readMetadata(request: Request): Promise<unknown> {
  if (!request.body) throw new SyntaxError();
  const reader = request.body.getReader();
  const body = Buffer.alloc(MAX_REQUEST_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done)
        return JSON.parse(new TextDecoder().decode(body.subarray(0, size)));
      // pyfltr: allow-comment — 本文の残りはアダプターが破棄する。cancelすると応答前にソケットが閉じる。
      if (size + value.byteLength > MAX_REQUEST_BYTES)
        throw new RegistrationBodyTooLarge();
      body.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export const POST: RequestHandler = async ({ request }) => {
  const now = performance.now();
  const { attempts } = admission;
  while (attempts.length && attempts[0] <= now - WINDOW_MS) attempts.shift();
  if (attempts.length >= MAX_ATTEMPTS || admission.active >= MAX_ATTEMPTS)
    return errorResponse(
      "temporarily_unavailable",
      {
        reason: "Too many client registration requests.",
        nextAction:
          "Wait for the Retry-After interval before registering again.",
      },
      429,
      {
        "Retry-After": String(
          attempts.length >= MAX_ATTEMPTS
            ? Math.ceil((attempts[0] + WINDOW_MS - now) / 1000)
            : 1,
        ),
      },
    );

  attempts.push(now);
  admission.active++;
  try {
    return await register(request);
  } finally {
    admission.active--;
  }
};

async function register(request: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await readMetadata(request);
  } catch (error) {
    if (error instanceof RegistrationBodyTooLarge)
      return errorResponse(
        "invalid_client_metadata",
        {
          reason: "Client metadata exceeds 16 KiB.",
          nextAction: "Reduce the registration body and retry.",
        },
        413,
      );
    return errorResponse("invalid_client_metadata", {
      reason: "The request body is not valid JSON.",
      nextAction:
        "Send the client metadata as a JSON object and retry the registration.",
    });
  }
  const parsed = RegisterRequestSchema.safeParse(payload);
  if (!parsed.success) {
    // Zodの文面は引用符と改行を含みerror_descriptionの文字種に収まらないため、項目名だけを返す
    const fields = [
      ...new Set(
        parsed.error.issues.map((issue) => issue.path.join(".") || "(root)"),
      ),
    ].join(", ");
    return errorResponse("invalid_client_metadata", {
      reason: `Invalid client metadata: ${fields}.`,
      nextAction:
        "Send redirect_uris as a non-empty array of absolute URLs and the other fields as strings, then retry the registration.",
    });
  }
  const metadata = parsed.data;
  const isPublic = metadata.token_endpoint_auth_method === "none";
  try {
    const client = await registerClient({
      redirect_uris: metadata.redirect_uris,
      token_endpoint_auth_method: metadata.token_endpoint_auth_method,
      grant_types: metadata.grant_types,
      response_types: metadata.response_types,
      client_name: metadata.client_name,
      scope: metadata.scope,
      client_secret: isPublic
        ? undefined
        : crypto.randomBytes(32).toString("hex"),
      client_secret_expires_at: isPublic ? undefined : 0,
    });
    return json(client, { status: 201 });
  } catch (error) {
    if (error instanceof RegistrationCapacityError)
      return errorResponse(
        "temporarily_unavailable",
        {
          reason: "The client registration store is full.",
          nextAction:
            "Reuse an existing client registration or contact the server operator.",
        },
        503,
      );
    throw error;
  }
}
