import { MutationObserver, QueryObserver } from "@tanstack/svelte-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rememberFailedOperation } from "#lib/client/failed-operation.ts";
import { shouldNotifyFailure } from "#lib/client/operation-error-notice.ts";
import { queryClient, showFailureInEditor } from "#lib/client/query-client.ts";
import {
  dismissToast,
  showErrorToast,
} from "#lib/client/ui/toast-store.svelte.ts";

vi.mock("#lib/client/trpc.ts", () => ({ trpc: {} }));
vi.mock("#lib/client/operation-error-notice.ts", () => ({
  shouldNotifyFailure: vi.fn(async () => true),
}));

const toastState = vi.hoisted(() => ({
  nextId: 1,
  active: new Map<number, { message: string; onDismiss?: () => void }>(),
}));
vi.mock("#lib/client/ui/toast-store.svelte.ts", () => ({
  showErrorToast: vi.fn(
    (message: string, options?: { onDismiss?: () => void }) => {
      const id = toastState.nextId++;
      toastState.active.set(id, { message, onDismiss: options?.onDismiss });
      return id;
    },
  ),
  dismissToast: vi.fn((id: number) => {
    const entry = toastState.active.get(id);
    if (!entry) return;
    toastState.active.delete(id);
    entry.onDismiss?.();
  }),
}));

beforeEach(() => {
  toastState.active.clear();
  vi.mocked(shouldNotifyFailure).mockReset().mockResolvedValue(true);
  vi.mocked(showErrorToast).mockClear();
  vi.mocked(dismissToast).mockClear();
});
afterEach(() => {
  document.body.innerHTML = "";
  queryClient.clear();
});

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++)
    await new Promise((resolve) => setTimeout(resolve));
}

function makeQueryError(path: string, message: string): Error {
  const error = new Error(message);
  rememberFailedOperation(error, { path, type: "query", context: {} });
  return error;
}

async function failQuery(queryKey: readonly unknown[], error: Error) {
  const observer = new QueryObserver(queryClient, {
    queryKey,
    queryFn: () => Promise.reject(error),
    enabled: true,
    retry: false,
  });
  const unsub = observer.subscribe(() => {});
  await flushMicrotasks();
  return unsub;
}

async function failMutation(meta?: Record<string, unknown>) {
  await new MutationObserver(queryClient, {
    meta,
    mutationFn: () => Promise.reject(new Error("保存に失敗しました。")),
  })
    .mutate()
    .catch(() => {});
  await new Promise((resolve) => setTimeout(resolve));
}

function showFailure(top: number, height: number) {
  document.body.innerHTML = '<p id="failure">保存に失敗しました。</p>';
  vi.spyOn(
    document.getElementById("failure")!,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(0, top, 100, height));
}

it.each([false, true])(
  "編集画面に戻した失敗だけ共通の通知から外す（接続確認が先=%s）",
  async (first) => {
    await failMutation();
    const pending = Promise.withResolvers<boolean>();
    vi.mocked(shouldNotifyFailure).mockReturnValueOnce(pending.promise);
    const error = new Error("変換失敗");
    await new MutationObserver(queryClient, {
      mutationFn: () => Promise.reject(error),
    })
      .mutate()
      .catch(() => {});
    if (first) {
      pending.resolve(true);
      await flushMicrotasks();
      expect(toastState.active.size).toBe(2);
    }
    showFailureInEditor(error);
    pending.resolve(true);
    await flushMicrotasks();
    expect(
      [...toastState.active.values()].map(({ message }) => message),
    ).toEqual(["保存に失敗しました。"]);
  },
);

it("失敗の文が画面に見えている時は、共通の通知を重ねない", async () => {
  showFailure(10, 24);
  await failMutation({ failureShownIn: "failure" });
  expect(showErrorToast).not.toHaveBeenCalled();
});

it.each([
  ["画面を離れて文がない", () => {}],
  ["文が隠れている", () => showFailure(0, 0)],
  ["文が画面の下に外れている", () => showFailure(window.innerHeight, 24)],
])("%s時は共通の通知で失敗を伝える", async (_, prepare) => {
  prepare();
  await failMutation({ failureShownIn: "failure" });
  expect(showErrorToast).toHaveBeenCalledOnce();
});

it("失敗の文を持たない操作は共通の通知で伝える", async () => {
  showFailure(10, 24);
  await failMutation();
  expect(showErrorToast).toHaveBeenCalledOnce();
});

it("自動取得の失敗は query 対象として通知可否を判定し、到達不能なら通知しない", async () => {
  vi.mocked(shouldNotifyFailure).mockResolvedValue(false);
  const unsub = await failQuery(
    ["lists", "active"],
    makeQueryError("lists.list", "処理に失敗しました"),
  );
  expect(shouldNotifyFailure).toHaveBeenCalledWith("query");
  expect(showErrorToast).not.toHaveBeenCalled();
  expect(toastState.active.size).toBe(0);
  unsub();
});

it("接続中に異なる複数のデータ取得が失敗したら、同じ理由でも1件の通知へまとめる", async () => {
  const unsub1 = await failQuery(
    ["lists", "active"],
    makeQueryError("lists.list", "処理に失敗しました"),
  );
  expect([...toastState.active.values()].map((t) => t.message)).toEqual([
    "リストの取得: 処理に失敗しました",
  ]);

  const unsub2 = await failQuery(
    ["timers"],
    makeQueryError("timers.list", "処理に失敗しました"),
  );
  expect([...toastState.active.values()].map((t) => t.message)).toEqual([
    "複数のデータの取得: 処理に失敗しました",
  ]);

  unsub1();
  unsub2();
});

it("異なる理由で複数のデータ取得が失敗したら、汎用文面1件へまとめ、全件成功で消す", async () => {
  let listsFail = true;
  let timersFail = true;
  const listsObs = new QueryObserver(queryClient, {
    queryKey: ["lists", "active"],
    queryFn: () =>
      listsFail
        ? Promise.reject(makeQueryError("lists.list", "リストエラー"))
        : Promise.resolve([]),
    enabled: true,
    retry: false,
  });
  const timersObs = new QueryObserver(queryClient, {
    queryKey: ["timers"],
    queryFn: () =>
      timersFail
        ? Promise.reject(makeQueryError("timers.list", "タイマーエラー"))
        : Promise.resolve({ timers: [] }),
    enabled: true,
    retry: false,
  });
  const unsub1 = listsObs.subscribe(() => {});
  const unsub2 = timersObs.subscribe(() => {});
  await flushMicrotasks();

  expect([...toastState.active.values()].map((t) => t.message)).toEqual([
    "複数のデータの取得に失敗しました。時間をおいて画面を開き直してください",
  ]);

  listsFail = false;
  await queryClient.refetchQueries({ queryKey: ["lists", "active"] });
  await flushMicrotasks();
  expect(toastState.active.size).toBe(1);

  timersFail = false;
  await queryClient.refetchQueries({ queryKey: ["timers"] });
  await flushMicrotasks();
  expect(toastState.active.size).toBe(0);

  unsub1();
  unsub2();
});

it("集約通知を閉じた後に新たな取得が失敗したら、単独の通知として表示する", async () => {
  const unsub1 = await failQuery(
    ["lists", "active"],
    makeQueryError("lists.list", "リストエラー"),
  );
  const [firstId] = [...toastState.active.keys()];
  dismissToast(firstId);
  expect(toastState.active.size).toBe(0);

  const unsub2 = await failQuery(
    ["timers"],
    makeQueryError("timers.list", "タイマーエラー"),
  );
  expect([...toastState.active.values()].map((t) => t.message)).toEqual([
    "タイマーの取得: タイマーエラー",
  ]);

  unsub1();
  unsub2();
});

it("断中に始まった通信エラーが回復後に判定された場合は通知せず1回だけ自動再取得して最新へそろえる", async () => {
  let attempt = 0;
  const observer = new QueryObserver(queryClient, {
    queryKey: ["timers"],
    queryFn: () => {
      attempt += 1;
      if (attempt === 1) {
        const error = new TypeError("Failed to fetch");
        rememberFailedOperation(error, {
          path: "timers.list",
          type: "query",
          context: {},
        });
        return Promise.reject(error);
      }
      return Promise.resolve({ timers: [] });
    },
    enabled: true,
    retry: false,
  });
  const unsub = observer.subscribe(() => {});
  await flushMicrotasks();

  expect(attempt).toBe(2);
  expect(toastState.active.size).toBe(0);
  expect(showErrorToast).not.toHaveBeenCalled();
  unsub();
});

it("データのあるクエリーが再取得中のあいだに古い失敗判定が終わっても通知しない", async () => {
  const notifyGate = Promise.withResolvers<boolean>();
  vi.mocked(shouldNotifyFailure).mockReturnValueOnce(notifyGate.promise);

  queryClient.setQueryData(["lists", "active"], [{ id: 1 }]);
  const refetchGate = Promise.withResolvers<unknown[]>();
  let attempt = 0;
  const observer = new QueryObserver(queryClient, {
    queryKey: ["lists", "active"],
    queryFn: () => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject(makeQueryError("lists.list", "一時失敗"));
      }
      return refetchGate.promise;
    },
    enabled: true,
    retry: false,
  });
  const unsub = observer.subscribe(() => {});
  await queryClient.refetchQueries({ queryKey: ["lists", "active"] });
  expect(attempt).toBe(1);

  const secondRefetch = queryClient.refetchQueries({
    queryKey: ["lists", "active"],
  });
  notifyGate.resolve(true);
  await flushMicrotasks();
  expect(showErrorToast).not.toHaveBeenCalled();
  expect(toastState.active.size).toBe(0);

  refetchGate.resolve([{ id: 2 }]);
  await secondRefetch;
  await flushMicrotasks();
  expect(showErrorToast).not.toHaveBeenCalled();
  unsub();
});
