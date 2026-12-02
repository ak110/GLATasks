import type { Cookies } from "@sveltejs/kit";
import type { z } from "zod";
import type {
  ManageSecuritySchema,
  PublicPasskeySchema,
} from "#lib/passkey-schemas.ts";
import { SSE_EVENTS } from "#lib/sse-events.ts";
import * as api from "../api/security";
import { publicPasskey } from "../api/passkey-public";
import { beginAuthentication } from "../api/passkey-webauthn";
import { setAttempt } from "../passkey-cookies";
import { ApiError } from "../api-errors";
import { notify, type OperationContext } from "./context";

interface SecurityContext extends OperationContext {
  cookies?: Cookies;
}
function cookies(ctx: SecurityContext) {
  if (!ctx.cookies) throw new ApiError("auth_failed");
  return ctx.cookies;
}
export const security = {
  list: (ctx: SecurityContext) => api.listSecurity(ctx.userId, ctx.cookies),
  async beginVerification(ctx: SecurityContext) {
    const result = await beginAuthentication(ctx.userId);
    setAttempt(cookies(ctx), "reauth", result.id);
    return result.options;
  },
  manage: (ctx: SecurityContext, input: z.infer<typeof ManageSecuritySchema>) =>
    api.manageSecurity(ctx.userId, cookies(ctx), input, () =>
      notify(ctx, [SSE_EVENTS.passkeysUpdated]),
    ),
  publicPasskey: (
    input: z.infer<typeof PublicPasskeySchema>,
    cookies: Cookies,
  ) =>
    publicPasskey(input, cookies, (userId) =>
      notify({ userId }, [SSE_EVENTS.passkeysUpdated]),
    ),
};
