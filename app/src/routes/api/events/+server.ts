import type { RequestHandler } from "./$types";
import {
  addConnection,
  removeConnection,
  replayEvents,
  formatEvent,
} from "#lib/server/sse.ts";
import { SSE_EVENTS } from "#lib/sse-events.ts";

const EVENT_STREAM_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache",
  "X-Accel-Buffering": "no",
};

export const GET: RequestHandler = async ({ locals, request, url }) => {
  const userId = locals.user_id;
  if (!userId) {
    return new Response("Unauthorized: log in at /auth/login and reconnect.", {
      status: 401,
    });
  }

  const lastEventId = parseLastEventId(
    request.headers.get("Last-Event-ID"),
    url.searchParams.get("lastEventId"),
  );

  const { signal } = request;
  const encoder = new TextEncoder();
  let accepted = false;
  let release: (() => void) | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        release?.();
        controller.close();
      };
      const connection = {
        enqueue: controller.enqueue.bind(controller),
        close,
      };
      if (!addConnection(userId, connection)) {
        controller.close();
        return;
      }
      accepted = true;
      if (signal.aborted) {
        removeConnection(userId, connection);
        controller.close();
        return;
      }
      if (lastEventId !== null) {
        replayEvents(userId, lastEventId, controller);
      } else {
        controller.enqueue(
          encoder.encode(
            formatEvent(undefined, SSE_EVENTS.connected, String(Date.now())),
          ),
        );
      }
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(
            encoder.encode(
              formatEvent(undefined, SSE_EVENTS.heartbeat, String(Date.now())),
            ),
          );
        } catch {
          release?.();
        }
      }, 30_000);
      release = () => {
        clearInterval(heartbeat);
        signal.removeEventListener("abort", close);
        removeConnection(userId, connection);
      };
      signal.addEventListener("abort", close, { once: true });
    },
    cancel() {
      release?.();
    },
  });
  // pyfltr: allow-comment — 非200では現行クライアントがすぐに再接続する。
  // pyfltr: allow-comment — 空行を送らず、Last-Event-IDを変えずに待ち時間だけを伝える。
  return new Response(accepted ? stream : "retry: 30000\n", {
    headers: EVENT_STREAM_HEADERS,
  });
};

function parseLastEventId(
  headerValue: string | null,
  queryValue: string | null,
): number | null {
  const raw = headerValue ?? queryValue;
  if (raw === null || raw === "") return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}
