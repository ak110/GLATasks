import { createMainDialogs } from "./main-dialogs.svelte.ts";
import { SvelteSet } from "svelte/reactivity";
import type { ShowType } from "#lib/schemas.ts";
import type { MainView } from "./main-url.ts";

export function createMainState(initial?: MainView) {
  let selectedListId = $state<number | null>(null);
  let showType = $state<ShowType>(initial?.showType ?? "active");
  let updatedTaskIds = new SvelteSet<number>();
  let addListTitle = $state("");
  let hasAddTaskText = $state(false);
  let taskPaneOpenings = $state(0);
  let openMenuId = $state<number | null>(null);
  let dragOverListId = $state<number | null>(null);
  let hasHash = $state(false);
  let archivePage = $state(0);
  let searchPage = $state(0);
  let searchQuery = $state(initial?.query ?? "");
  let debouncedQuery = $state(initial?.query ?? "");
  setShownPage(initial?.page ?? 0);
  let pendingResult = $state<{
    listId: number;
    taskId: number;
    check?: "pending" | "done";
    page: number;
    showType: ShowType;
  }>();
  let taskList = $state<{ scrollToTop: () => void }>();

  const dialogs = createMainDialogs();

  function setShownPage(page: number) {
    searchPage = debouncedQuery ? page : 0;
    archivePage = !debouncedQuery && showType === "archived" ? page : 0;
  }

  return {
    dialogs,
    get view(): MainView {
      return {
        listId: hasHash ? selectedListId : null,
        showType,
        query: debouncedQuery,
        page: debouncedQuery
          ? searchPage
          : showType === "archived"
            ? archivePage
            : 0,
      };
    },
    showView(view: MainView) {
      if (view.listId !== null) selectedListId = view.listId;
      hasHash = view.listId !== null;
      showType = view.showType;
      searchQuery = view.query;
      debouncedQuery = view.query;
      setShownPage(view.page);
    },
    get selectedListId() {
      return selectedListId;
    },
    set selectedListId(value: typeof selectedListId) {
      if (selectedListId !== value) {
        archivePage = 0;
        searchPage = 0;
      }
      selectedListId = value;
    },
    get showType() {
      return showType;
    },
    set showType(value: typeof showType) {
      if (showType !== value) {
        archivePage = 0;
        searchPage = 0;
      }
      showType = value;
    },
    get updatedTaskIds() {
      return updatedTaskIds;
    },
    set updatedTaskIds(value: typeof updatedTaskIds) {
      updatedTaskIds = value;
    },
    get addListTitle() {
      return addListTitle;
    },
    set addListTitle(value: typeof addListTitle) {
      addListTitle = value;
    },
    get taskPaneOpenings() {
      return taskPaneOpenings;
    },
    set taskPaneOpenings(value: typeof taskPaneOpenings) {
      taskPaneOpenings = value;
    },
    get hasAddTaskText() {
      return hasAddTaskText;
    },
    set hasAddTaskText(value: typeof hasAddTaskText) {
      hasAddTaskText = value;
    },
    get openMenuId() {
      return openMenuId;
    },
    set openMenuId(value: typeof openMenuId) {
      openMenuId = value;
    },
    get dragOverListId() {
      return dragOverListId;
    },
    set dragOverListId(value: typeof dragOverListId) {
      dragOverListId = value;
    },
    get hasHash() {
      return hasHash;
    },
    set hasHash(value: typeof hasHash) {
      hasHash = value;
    },
    get searchQuery() {
      return searchQuery;
    },
    set searchQuery(value: typeof searchQuery) {
      if (searchQuery !== value) {
        searchPage = 0;
        archivePage = 0;
      }
      searchQuery = value;
    },
    get archivePage() {
      return archivePage;
    },
    set archivePage(value: number) {
      archivePage = value;
    },
    get searchPage() {
      return searchPage;
    },
    set searchPage(value: number) {
      searchPage = value;
    },
    get debouncedQuery() {
      return debouncedQuery;
    },
    set debouncedQuery(value: typeof debouncedQuery) {
      debouncedQuery = value;
    },
    get pendingResult() {
      return pendingResult;
    },
    set pendingResult(value: typeof pendingResult) {
      pendingResult = value;
    },
    get taskList() {
      return taskList;
    },
    set taskList(value: typeof taskList) {
      taskList = value;
    },
  };
}
export type MainState = ReturnType<typeof createMainState>;
