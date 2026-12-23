import { afterEach, expect, it, vi } from "vitest";
import { trpc } from "#lib/client/trpc.ts";
import { classifySendError, SendTimeoutError } from "./operations.ts";

afterEach(() => vi.unstubAllGlobals());

const trpcError = (code: string, httpStatus: number) =>
  Response.json(
    [{ error: { message: "失敗", code: -32000, data: { code, httpStatus } } }],
    { status: httpStatus },
  );

it.each([
  ["通信エラー", () => Promise.reject(new TypeError("Failed")), "retry"],
  ["中継の502", () => new Response("Bad Gateway", { status: 502 }), "retry"],
  ["応答の横取り", () => new Response("<html>"), "retry"],
  ["ログインの期限切れ", () => new Response("no", { status: 401 }), "retry"],
  ["利用者の不一致", () => trpcError("UNAUTHORIZED", 401), "retry"],
  ["本文の無い500", () => new Response(null, { status: 500 }), "server"],
  ["内部エラー", () => trpcError("INTERNAL_SERVER_ERROR", 500), "server"],
  ["衝突", () => trpcError("CONFLICT", 409), "conflict"],
  ["対象なし", () => trpcError("NOT_FOUND", 404), "rejected"],
  ["大きすぎる本文", () => new Response("", { status: 413 }), "rejected"],
])("%sを%sへ分類する", async (_name, respond, expected) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => respond()),
  );
  const error: unknown = await trpc.tasks.create
    .mutate({ listId: 1, text: "追加" })
    .catch((reason: unknown) => reason);
  expect(classifySendError(error)).toBe(expected);
});

it("無応答の打ち切りは送り直し、想定外の例外は失敗として扱う", () => {
  expect(classifySendError(new SendTimeoutError())).toBe("retry");
  expect(classifySendError(new Error("実装の誤り"))).toBe("rejected");
});
