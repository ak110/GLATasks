import { logFailure } from "#lib/server/service-log.ts";
import { fail, redirect } from "@sveltejs/kit";
import * as api from "#lib/server/api/auth.ts";
import { loginSource } from "#lib/server/login-throttle.ts";
import { getSessionGeneration } from "#lib/server/api/passkey-common.ts";
import { safeReturnTo } from "#lib/return-to.ts";
import { issueAutoAddGrant } from "#lib/server/api/security.ts";
import {
  createSessionToken,
  sessionIdOf,
  setSessionCookie,
} from "#lib/server/session.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url }) => {
  if (locals.user_id) {
    redirect(302, safeReturnTo(url.searchParams.get("returnTo")));
  }
  return {};
};

export const actions: Actions = {
  default: async ({ request, cookies, url, getClientAddress, setHeaders }) => {
    const data = await request.formData();
    const user = data.get("user") as string;
    const password = data.get("password") as string;

    if (!user || !password) {
      return fail(400, {
        error: "ユーザーIDとパスワードを入力してください。",
        user,
        retryAfterSeconds: 0,
      });
    }

    const result = await api.loginWithPassword(
      user,
      password,
      loginSource(request.headers.get("x-real-ip") ?? getClientAddress()),
    );
    if (result.status !== "ok") {
      const retryAfterSeconds = Math.ceil(result.retryAfterMs / 1000);
      if (retryAfterSeconds > 0)
        setHeaders({ "Retry-After": String(retryAfterSeconds) });
      return result.status === "waiting"
        ? fail(429, {
            error:
              "パスワードでのログインの失敗が続いています。パスキーなら待たずにログインできます。",
            user,
            retryAfterSeconds,
          })
        : fail(401, {
            error:
              "ユーザーIDまたはパスワードが異なります。入力を確かめてから、もう一度ログインしてください。",
            user,
            retryAfterSeconds,
          });
    }
    const userInfo = result.user;

    const generation = (await getSessionGeneration(userInfo.id)) ?? 0;
    const token = await createSessionToken(userInfo.id, generation);
    setSessionCookie(cookies, token);
    const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
    const destination = new URL(returnTo, url);
    if (
      destination.pathname !== "/share/ingest" ||
      destination.searchParams.get("in_popup") !== "1"
    ) {
      try {
        await issueAutoAddGrant(
          cookies,
          userInfo.id,
          generation,
          sessionIdOf(token),
        );
      } catch {
        logFailure("passkey");
      }
    }

    redirect(302, returnTo);
  },
};
