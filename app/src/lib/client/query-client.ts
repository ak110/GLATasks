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
import {
  describeFailedOperation,
  extractErrorMessage,
  isNetworkError,
} from "#lib/client/ui/extract-error-message.ts";
import { refetchLatest } from "#lib/client/query-refetch.ts";

type NotificationQuery = Query<unknown, unknown, unknown>;
const mutationToasts = new WeakMap<object, number>();
const activeQueryErrors = new Map<
  object,
  { message: string; detail: string }
>();
const networkRecoveredRetried = new WeakSet<object>();
let queryToastId: number | undefined;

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
        dismissMutationToast(mutation.meta);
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
      // pyfltr: allow-comment — 既定では、読んだことのある項目の変化だけが画面へ届く。リストの取得後に初めて読む部品などが、古い「読み込み中」を表示し続けないよう、全項目の変化を届ける。
      notifyOnChangeProps: "all",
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
    networkRecoveredRetried.delete(event.query);
    removeQueryError(event.query);
    return;
  }
  if (event.type === "removed") {
    networkRecoveredRetried.delete(event.query);
    removeQueryError(event.query);
    return;
  }
  if (!browser) return;
  if (
    (event.type === "observerRemoved" ||
      event.type === "observerOptionsUpdated") &&
    event.query.meta?.dismissToastOnDeactivate &&
    !event.query.isActive()
  ) {
    removeQueryError(event.query);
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
      if (query) removeQueryError(query);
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

function formatQueryErrorToast(): string {
  const entries = [...activeQueryErrors.values()];
  const uniqueMessages = new Set(entries.map((entry) => entry.message));
  if (uniqueMessages.size === 1) return entries[0].message;
  const uniqueDetails = new Set(entries.map((entry) => entry.detail));
  if (uniqueDetails.size === 1) {
    return `複数のデータの取得: ${entries[0].detail}`;
  }
  return "複数のデータの取得に失敗しました。時間をおいて画面を開き直してください";
}

function syncQueryErrorToast(): void {
  const previousId = queryToastId;
  queryToastId = undefined;
  if (previousId !== undefined) dismissToast(previousId);
  if (activeQueryErrors.size === 0) return;
  const id = showErrorToast(formatQueryErrorToast(), {
    onDismiss: () => {
      if (queryToastId === id) {
        queryToastId = undefined;
        activeQueryErrors.clear();
      }
    },
  });
  queryToastId = id;
}

function removeQueryError(query: object): void {
  if (!activeQueryErrors.delete(query)) return;
  if (activeQueryErrors.size === 0) syncQueryErrorToast();
}

async function presentQueryError(error: unknown, query: NotificationQuery) {
  if (!(await shouldNotifyFailure("query"))) return;
  await tick();
  if (
    query.state.status !== "error" ||
    query.state.error !== error ||
    query.state.fetchStatus === "fetching"
  )
    return;
  if (query.meta?.dismissToastOnDeactivate && !query.isActive()) {
    removeQueryError(query);
    return;
  }
  if (hasVisibleInline(query.queryHash)) {
    removeQueryError(query);
    return;
  }
  if (isNetworkError(error) && !networkRecoveredRetried.has(query)) {
    networkRecoveredRetried.add(query);
    void refetchLatest(queryClient, [query.queryKey]);
    return;
  }
  activeQueryErrors.set(query, {
    message: describeFailedOperation(error),
    detail: extractErrorMessage(error),
  });
  syncQueryErrorToast();
}

function dismissMutationToast(key: object) {
  const id = mutationToasts.get(key);
  if (id === undefined) return;
  dismissToast(id);
  mutationToasts.delete(key);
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
const operationNotices = new WeakMap<Error, number | "inline">();

// pyfltr: allow-comment — 失敗した入力を編集画面へ戻すのと、接続確認を終えて通知するのは、どちらが先にもなる。
export function showFailureInEditor(error: Error): void {
  const id = operationNotices.get(error);
  if (typeof id === "number") dismissToast(id);
  operationNotices.set(error, "inline");
}

function handleError(error: unknown, meta: MutationMeta | undefined): void {
  const key = meta?.dismissOnSuccess ? meta : undefined;
  if (key) pendingNotices.set(key, error);
  void (async () => {
    if (!(await shouldNotifyFailure())) return;
    await tick();
    if (isShownInline(meta)) return;
    if (key) {
      if (!pendingNotices.has(key) || pendingNotices.get(key) !== error) return;
      dismissMutationToast(key);
      mutationToasts.set(key, showErrorToast(describeFailedOperation(error)));
    } else {
      if (error instanceof Error && operationNotices.get(error) === "inline")
        return;
      const id = showErrorToast(describeFailedOperation(error));
      if (error instanceof Error) operationNotices.set(error, id);
    }
  })();
}
