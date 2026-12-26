import { MutationObserver, QueryObserver } from "@tanstack/svelte-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { operationContext } from "#lib/client/failed-operation.ts";
import { queryClient } from "#lib/client/query-client.ts";
import { calorieItemsOptions } from "#lib/client/query-options.ts";
import { trpc } from "#lib/client/trpc.ts";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";

vi.mock("#lib/client/operation-error-notice.ts", () => ({
  shouldNotifyFailure: vi.fn(async () => true),
}));
vi.mock("#lib/client/ui/toast-store.svelte.ts", () => ({
  showErrorToast: vi.fn(),
  dismissToast: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(showErrorToast).mockClear();
  vi.stubGlobal("fetch", () =>
    Promise.reject(new TypeError("Failed to fetch")),
  );
});
afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

const mutate = (mutationFn: () => Promise<unknown>) =>
  new MutationObserver(queryClient, { mutationFn }).mutate().catch(() => {});

async function toastMessage() {
  await vi.waitFor(() => expect(showErrorToast).toHaveBeenCalledOnce());
  return vi.mocked(showErrorToast).mock.calls[0][0];
}

it("書き換える操作の通信失敗は、操作の名前と反映の確認を伝える", async () => {
  await mutate(() => trpc.calories.deleteItem.mutate({ itemId: 1 }));
  const message = await toastMessage();
  expect(message).toMatch(/^品目の削除: 通信に失敗しました/);
  expect(message).toContain("反映されたかを確かめて");
});

it("更新の仕組みで送る読み取りの通信失敗は、渡した名前を伝え、反映の確認を求めない", async () => {
  await mutate(() =>
    trpc.calories.allRecords.query(
      undefined,
      operationContext("記録のエクスポート"),
    ),
  );
  const message = await toastMessage();
  expect(message).toMatch(/^記録のエクスポート: 通信に失敗しました/);
  expect(message).not.toContain("反映");
});

it("画面のデータの取得の通信失敗は、取得の失敗だと伝え、反映の確認を求めない", async () => {
  const unsubscribe = new QueryObserver(queryClient, {
    ...calorieItemsOptions(),
    enabled: true,
    retry: false,
  }).subscribe(() => {});
  const message = await toastMessage();
  unsubscribe();
  expect(message).toMatch(/^カロリーの取得: 通信に失敗しました/);
  expect(message).not.toContain("反映");
});

it("まとめて送った操作が一緒に失敗しても、それぞれの名前を伝える", async () => {
  await Promise.all([
    mutate(() => trpc.lists.delete.mutate({ listId: 1 })),
    mutate(() => trpc.timers.delete.mutate({ timerId: 1 })),
  ]);
  await vi.waitFor(() => expect(showErrorToast).toHaveBeenCalledTimes(2));
  expect(
    vi.mocked(showErrorToast).mock.calls.map(([message]) => message),
  ).toEqual([
    expect.stringMatching(/^リストの削除: /),
    expect.stringMatching(/^タイマーの削除: /),
  ]);
});

it("中継が返したJSONでない応答は、内部の文を出さずに通信の失敗として伝える", async () => {
  vi.stubGlobal(
    "fetch",
    async () => new Response("bad gateway", { status: 502 }),
  );
  await mutate(() => trpc.lists.create.mutate({ title: "買い物" }));
  expect(await toastMessage()).toMatch(
    /^リストの追加: 通信に失敗しました。反映されたかを確かめて/,
  );
});

it("サーバーが失敗を返した時も、操作の名前を付けて伝える", async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
  await mutate(() => trpc.lists.create.mutate({ title: "買い物" }));
  expect(await toastMessage()).toBe(
    "リストの追加: 処理に失敗しました。時間をおいて操作をやり直してください",
  );
});
