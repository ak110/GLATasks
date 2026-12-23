import { logFailure } from "#lib/server/service-log.ts";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import type { RequestHandler } from "@sveltejs/kit";
import { appRouter } from "#lib/server/trpc.ts";

export const GET: RequestHandler = async (event) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: event.request,
    router: appRouter,
    createContext: () => ({
      cookies: event.cookies,
      userId: event.locals.user_id ?? null,
      tabId: event.request.headers.get("x-tab-id"),
      pageUserId: event.request.headers.get("x-page-user-id"),
    }),
    onError: ({ error }) => {
      if (error.code !== "INTERNAL_SERVER_ERROR") return;
      logFailure("trpc");
    },
  });
};

export const POST: RequestHandler = GET;
