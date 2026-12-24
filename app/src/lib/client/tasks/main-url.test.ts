import { describe, expect, it } from "vitest";
import { formatMainHash, parseMainHash, type MainView } from "./main-url.ts";

const initial: MainView = {
  listId: null,
  showType: "active",
  query: "",
  page: 0,
};

describe("タスク画面の表示とURL", () => {
  it.each<[string, Partial<MainView>]>([
    ["", {}],
    ["#12", { listId: 12 }],
    ["#?show=all", { showType: "all" }],
    ["#12?show=archived&page=3", { listId: 12, showType: "archived", page: 2 }],
  ])("%sと表示を相互に変換する", (hash, view) => {
    expect(formatMainHash({ ...initial, ...view })).toBe(hash);
    expect(parseMainHash(hash)).toEqual({ ...initial, ...view });
  });

  it("記号や日本語を含む検索語も、そのまま戻る", () => {
    const view = { ...initial, listId: 1, query: "牛乳 & #1? 100%+" };
    const url = new URL("https://example.com/" + formatMainHash(view));
    expect(url.hash).toBe(formatMainHash(view));
    expect(parseMainHash(url.hash)).toEqual(view);
  });

  it.each(["#abc", "#12x", "#-1", "#?show=none&page=0", "#?page=x"])(
    "読めない値は既定の表示にする（%s）",
    (hash) => {
      expect(parseMainHash(hash)).toEqual(initial);
    },
  );
});
