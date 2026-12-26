import { json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { PublicPasskeySchema } from "#lib/passkey-schemas.ts";
import { security } from "#lib/server/operations/security.ts";
import {
  ApiError,
  getErrorStatus,
  getPublicError,
} from "#lib/server/api-errors.ts";

export const GET: RequestHandler = () =>
  json({ available: true }, { headers: { "Cache-Control": "no-store" } });
export const POST: RequestHandler = async ({ request, cookies }) => {
  try {
    const parsed = PublicPasskeySchema.safeParse(
      await request.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return undefined;
        throw error;
      }),
    );
    if (!parsed.success)
      return json(
        {
          error: "入力内容が不正です。入力を確認して操作をやり直してください。",
        },
        { status: 400 },
      );
    return json(await security.publicPasskey(parsed.data, cookies), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return json(
      {
        error: getPublicError(error).message,
        code:
          error instanceof ApiError && error.code === "unknown_credential"
            ? error.code
            : undefined,
      },
      {
        status: getErrorStatus(error),
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
};
