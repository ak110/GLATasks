import { tick } from "svelte";
import { SvelteURLSearchParams } from "svelte/reactivity";
import { queryKeys } from "#lib/client/query-options.ts";
import type { ShowType } from "#lib/schemas.ts";
import type { QueryClient } from "@tanstack/svelte-query";
import type { RouterOutputs } from "#lib/client/trpc.ts";
import type { MainState } from "./main-state.svelte.ts";
import { formatMainHash, parseMainHash } from "./main-url.ts";

export function createMainNavigation(
  queryClient: QueryClient,
  state: MainState,
  getLists: () => RouterOutputs["lists"]["list"],
  isListsReady: () => boolean,
  // pyfltr: allow-comment — SvelteKitの印がない履歴は、ほかの画面から「戻る」とURLだけが変わって画面が移らないため、`goto`で足す。
  pushUrl: (hash: string) => Promise<void>,
  isLeaving: () => boolean,
) {
  let initialized = $state(false);
  let pushing = $state(0);
  let pathname = "";

  function clearSelection() {
    state.selectedListId = null;
    state.hasHash = false;
    state.updatedTaskIds.clear();
    localStorage.removeItem("selectedList");
  }

  function normalize() {
    if (!isListsReady()) return;
    if (
      state.selectedListId !== null &&
      !getLists().some((list) => list.id === state.selectedListId)
    ) {
      clearSelection();
    }
  }

  function selectInitialList() {
    const lists = getLists();
    const isListed = (listId: number) => lists.some(({ id }) => id === listId);
    const { listId } = parseMainHash(location.hash);
    if (listId !== null) {
      if (isListed(listId)) openList(listId);
      else clearSelection();
      return;
    }
    const urlListId = Number(
      new SvelteURLSearchParams(location.search).get("list"),
    );
    if (urlListId && isListed(urlListId)) {
      openList(urlListId);
      return;
    }
    const savedId = Number(localStorage.getItem("selectedList"));
    const initial = lists.find(({ id }) => id === savedId) ?? lists[0];
    if (!initial) {
      clearSelection();
      return;
    }
    state.selectedListId = initial.id;
    localStorage.setItem("selectedList", String(initial.id));
  }

  function openList(listId: number) {
    state.selectedListId = listId;
    state.hasHash = true;
    localStorage.setItem("selectedList", String(listId));
  }

  $effect(() => {
    pathname = location.pathname;
    function onHashChange() {
      const view = parseMainHash(location.hash);
      state.showView(view);
      if (view.listId !== null) {
        localStorage.setItem("selectedList", String(view.listId));
      }
    }
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      pathname = "";
    };
  });

  $effect(() => {
    if (!isListsReady()) return;
    if (!initialized) {
      // pyfltr: allow-comment — 一覧を待つ間に変えた検索語とページを、最初のリストの選択で失わせない。
      const { archivePage, searchPage } = state;
      if (!state.pendingResult) selectInitialList();
      state.archivePage = archivePage;
      state.searchPage = searchPage;
      initialized = true;
    }
    normalize();
  });

  $effect(() => {
    const hash = formatMainHash(state.view);
    if (!initialized || pushing > 0) return;
    // pyfltr: allow-comment — 別の画面へ移り始めた後に、移り先のURLを書き換えない。
    if (location.pathname !== pathname || location.hash === hash) return;
    history.replaceState(history.state, "", pathname + hash);
  });

  async function push() {
    // pyfltr: allow-comment — 応答を待つ間に別の画面へ移り始めていたら、移り先のURLを変えず、移動も止めない。
    if (isLeaving() || location.pathname !== pathname) return;
    const hash = formatMainHash(state.view);
    if (location.hash === hash) return;
    pushing++;
    try {
      await pushUrl(hash);
    } finally {
      pushing--;
    }
  }

  function selectList(listId: number, fromSearch = false) {
    if (
      (!fromSearch || isListsReady()) &&
      !getLists().some((list) => list.id === listId)
    )
      return;
    openList(listId);
    state.updatedTaskIds.clear();
    void push();
  }

  function backToLists() {
    state.hasHash = false;
    void push();
  }

  async function changeShowType(type: ShowType) {
    state.showType = type;
    state.updatedTaskIds.clear();
    // pyfltr: allow-comment — 画面が前の表示範囲の一覧を参照している間に取り直すと、もう表示しない一覧の失敗まで通知される。
    await tick();
    await queryClient.invalidateQueries({ queryKey: queryKeys.lists });
    normalize();
  }

  return { selectList, backToLists, changeShowType };
}
