import { flushSync } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { QueryClient } from "@tanstack/svelte-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RouterOutputs } from "#lib/client/trpc.ts";
import { createMainState, type MainState } from "./main-state.svelte.ts";
import { createMainNavigation } from "./main-navigation.svelte.ts";
import { parseMainHash } from "./main-url.ts";

type Lists = RouterOutputs["lists"]["list"];

function list(id: number): Lists[number] {
  return {
    id,
    title: `リスト${id}`,
    status: "active",
    sortOrder: 0,
    lastUpdated: "2026-11-06T00:00:00Z",
    todoCount: 0,
  };
}

describe("タスク画面の表示とURLの同期", () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    history.replaceState({}, "", "/");
    localStorage.clear();
  });

  function open(url: string, initialLists: Lists | undefined) {
    history.replaceState({ kept: true }, "", url);
    const lists = new SvelteMap<string, Lists>();
    if (initialLists) lists.set("data", initialLists);
    const state: MainState = createMainState(parseMainHash(location.hash));
    const pushUrl = vi.fn(async (hash: string) => {
      await Promise.resolve();
      history.pushState({}, "", location.pathname + hash);
    });
    const leaving = { value: false };
    let navigation!: ReturnType<typeof createMainNavigation>;
    cleanup = $effect.root(() => {
      navigation = createMainNavigation(
        new QueryClient(),
        state,
        () => lists.get("data") ?? [],
        () => lists.has("data"),
        pushUrl,
        () => leaving.value,
      );
    });
    flushSync();
    return { lists, state, navigation, pushUrl, leaving };
  }

  it("選択中のリストが空一覧への更新で消えたら、選択・hash・保存値を解除する", () => {
    const { lists, state } = open("/#1", [list(1)]);
    expect(state.selectedListId).toBe(1);
    lists.set("data", []);
    flushSync();
    expect(state.selectedListId).toBeNull();
    expect(state.hasHash).toBe(false);
    expect(location.hash).toBe("");
    expect(localStorage.getItem("selectedList")).toBeNull();
  });

  it("URLの表示の種類・検索語・ページを、リストの一覧を待つ間も後も保つ", () => {
    const hash = "#2?show=archived&page=3";
    const { lists, state } = open("/" + hash, undefined);
    expect(state.showType).toBe("archived");
    expect(location.hash).toBe(hash);
    lists.set("data", [list(1), list(2)]);
    flushSync();
    expect(state.selectedListId).toBe(2);
    expect(state.archivePage).toBe(2);
    expect(location.hash).toBe(hash);
  });

  it("リストを開いていないURLの検索とページも復元する", () => {
    const { state } = open("/#?q=apple&page=2", [list(1)]);
    expect(state.searchQuery).toBe("apple");
    expect(state.searchPage).toBe(1);
    expect(location.hash).toBe("#?q=apple&page=2");
  });

  it("表示の切り替えは、今の履歴の印を残してURLを書き換える", () => {
    const { state } = open("/#1", [list(1)]);
    const length = history.length;
    state.showType = "all";
    state.searchQuery = "apple";
    state.debouncedQuery = "apple";
    flushSync();
    expect(location.hash).toBe("#1?show=all&q=apple");
    expect(history.length).toBe(length);
    expect(history.state).toEqual({ kept: true });
  });

  it("リストを開くと履歴を足し、足し終わるまで前の履歴を書き換えない", async () => {
    const { state, navigation, pushUrl } = open("/#1?show=all", [
      list(1),
      list(2),
    ]);
    const replace = vi.spyOn(history, "replaceState");
    navigation.selectList(2);
    flushSync();
    expect(state.hasHash).toBe(true);
    expect(pushUrl).toHaveBeenCalledExactlyOnceWith("#2?show=all");
    await vi.waitFor(() => expect(location.hash).toBe("#2?show=all"));
    await Promise.resolve();
    flushSync();
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });

  it("「戻る」で変わったURLの表示へ替え、URLを書き戻さない", () => {
    const { state } = open("/#1", [list(1), list(2)]);
    history.replaceState({}, "", "/#2?show=archived&page=2");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    flushSync();
    expect(state.selectedListId).toBe(2);
    expect(state.showType).toBe("archived");
    expect(state.archivePage).toBe(1);
    expect(location.hash).toBe("#2?show=archived&page=2");
  });

  it("別の画面へ移り始めた後は、移り先のURLを書き換えない", () => {
    const { state } = open("/#1", [list(1)]);
    history.replaceState({}, "", "/timers");
    state.showType = "all";
    flushSync();
    expect(location.pathname + location.hash).toBe("/timers");
  });

  it("別の画面へ移った後と移る途中に届いた選択は、履歴を足さない", () => {
    const { navigation, pushUrl, leaving } = open("/#1", [
      list(1),
      list(2),
      list(3),
    ]);
    leaving.value = true;
    navigation.selectList(2);
    expect(pushUrl).not.toHaveBeenCalled();
    leaving.value = false;
    history.replaceState({}, "", "/timers");
    navigation.selectList(3);
    expect(pushUrl).not.toHaveBeenCalled();
    expect(location.pathname + location.hash).toBe("/timers");
  });

  it("画面が破棄された後に同じパスへ戻っていても、古い選択で履歴を足さない", () => {
    const { navigation, pushUrl } = open("/#1", [list(1), list(2)]);
    cleanup?.();
    cleanup = undefined;
    navigation.selectList(2);
    expect(pushUrl).not.toHaveBeenCalled();
  });

  it("リストの一覧を待つ間に書き換えた検索語とページを、一覧が届いた後も保つ", () => {
    const typed = open("/#?q=apple&page=2", undefined);
    typed.state.searchQuery = "banana";
    typed.lists.set("data", [list(1)]);
    flushSync();
    expect(typed.state.searchQuery).toBe("banana");
    expect(typed.state.searchPage).toBe(0);
    cleanup?.();

    const paged = open("/#?q=apple&page=2", undefined);
    paged.state.searchPage = 2;
    paged.lists.set("data", [list(1)]);
    flushSync();
    expect(paged.state.searchPage).toBe(2);
    expect(location.hash).toBe("#?q=apple&page=3");
  });
});
