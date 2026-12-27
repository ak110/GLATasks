import { browser } from "$app/env";
import {
  QueryClient,
  QueryCache,
  MutationCache,
  type MutationMeta,
  type Query,
} from "@tanstack/svelte-query";
import { tick } from "svelte";
import {
  showErrorToast,
  dismissToast,
} from "#lib/client/ui/toast-store.svelte.ts";
import { shouldNotifyFailure } from "#lib/client/operation-error-notice.ts";
import { CONNECTIVITY_RECOVERED_EVENT } from "#lib/client/sse/connection-recovery.svelte.ts";
import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";
import { refetchLatest } from "#lib/client/query-refetch.ts";

type NotificationQuery = Query<unknown, unknown, unknown>;
const queryToasts = new WeakMap<object, number>();
const queryCache = new QueryCache({
  onError: (error, query) => {
    if (!browser) return;
    void presentQueryError(error, query);
  },
});

export const queryClient = new QueryClient({
  queryCache,
  mutationCache: new MutationCache({
    onSuccess: (_data, _variables, _result, mutation) => {
      if (mutation.meta?.dismissOnSuccess) {
        pendingNotices.delete(mutation.meta);
        dismissQueryToast(mutation.meta);
      }
    },
    onError: (error, _variables, _result, mutation) =>
      handleError(error, mutation.meta),
  }),
  defaultOptions: {
    queries: {
      // svelte-query 6.2.3以降はSSR中もクエリーを購読して取得を始める。
      // サーバー上で取得が失敗すると、エラー処理の接続チェックがブラウザ専用API（document）へ触れて
      // Node.jsプロセスが例外終了するため、取得はブラウザでだけ行う。
      // 個別にenabledを指定するクエリーは、SSR時の初期状態で条件が偽になることを前提とする
      enabled: browser,
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      refetchOnWindowFocus: "always",
      retry: 1,
    },
  },
});

if (browser) {
  window.addEventListener(CONNECTIVITY_RECOVERED_EVENT, () => {
    void refetchLatest(queryClient);
  });
}

queryCache.subscribe((event) => {
  if (event.type === "updated" && event.action.type === "success") {
    dismissQueryToast(event.query);
    return;
  }
  if (!browser) return;
  if (
    (event.type === "observerRemoved" ||
      event.type === "observerOptionsUpdated") &&
    event.query.meta?.dismissToastOnDeactivate &&
    !event.query.isActive()
  ) {
    dismissQueryToast(event.query);
  }
  if (
    event.type === "observerAdded" ||
    event.type === "observerOptionsUpdated" ||
    event.type === "observerResultsUpdated"
  ) {
    void reconcileVisibleQueryErrorToasts();
  }
});

export async function reconcileVisibleQueryErrorToasts(): Promise<void> {
  if (!browser) return;
  await tick();
  document
    .querySelectorAll<HTMLElement>("[data-query-error-key]")
    .forEach((element) => {
      if (element.getClientRects().length === 0) return;
      const key = element.dataset.queryErrorKey;
      const query = key ? queryCache.get(key) : undefined;
      if (query) dismissQueryToast(query);
    });
}

function hasVisibleInline(queryHash: string): boolean {
  return [
    ...document.querySelectorAll<HTMLElement>("[data-query-error-key]"),
  ].some(
    (element) =>
      element.dataset.queryErrorKey === queryHash &&
      element.getClientRects().length > 0,
  );
}

async function presentQueryError(error: unknown, query: NotificationQuery) {
  if (!(await shouldNotifyFailure())) return;
  await tick();
  if (query.state.status !== "error" || query.state.error !== error) return;
  dismissQueryToast(query);
  if (query.meta?.dismissToastOnDeactivate && !query.isActive()) return;
  if (!hasVisibleInline(query.queryHash)) {
    queryToasts.set(query, showErrorToast(describeFailedOperation(error)));
  }
}

function dismissQueryToast(query: object) {
  const id = queryToasts.get(query);
  if (id === undefined) return;
  dismissToast(id);
  queryToasts.delete(query);
}

// pyfltr: allow-comment — 失敗を画面の中にも出す操作は、`meta.failureShownIn`にその文の要素のIDを持つ。文が見える位置にない時は、失敗に気付けるよう共通の通知を出す。
function isShownInline(meta: MutationMeta | undefined): boolean {
  const id = meta?.failureShownIn;
  const element = typeof id === "string" && document.getElementById(id);
  if (!element) return false;
  const { top, bottom, height } = element.getBoundingClientRect();
  return height > 0 && top >= 0 && bottom <= window.innerHeight;
}

const pendingNotices = new WeakMap<object, unknown>();
function handleError(error: unknown, meta: MutationMeta | undefined): void {
  const key = meta?.dismissOnSuccess ? meta : undefined;
  if (key) pendingNotices.set(key, error);
  void (async () => {
    if (!(await shouldNotifyFailure())) return;
    await tick();
    if (isShownInline(meta)) return;
    if (key) {
      if (!pendingNotices.has(key) || pendingNotices.get(key) !== error) return;
      dismissQueryToast(key);
      queryToasts.set(key, showErrorToast(describeFailedOperation(error)));
    } else showErrorToast(describeFailedOperation(error));
  })();
}
