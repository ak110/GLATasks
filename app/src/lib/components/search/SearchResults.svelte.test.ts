import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { SearchTaskResult } from "#lib/types.ts";
import SearchResults from "./SearchResults.svelte";

describe("検索結果の取得状態", () => {
  it("検索の待機をアイコンと読み上げで示し、完了時は空結果に切り替える", async () => {
    const { rerender } = render(SearchResults, {
      query: "検索語",
      searchResultsByList: new Map(),
      isLoading: true,
      onGoToResult: vi.fn(),
    });
    const indicator = screen.getByTestId("busy-indicator");
    expect(indicator).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("検索中")).toHaveClass("sr-only");
    expect(
      screen.queryByText("該当するタスクはありません"),
    ).not.toBeInTheDocument();

    await rerender({ isLoading: false });
    expect(indicator).not.toBeInTheDocument();
    expect(screen.queryByText("検索中")).not.toBeInTheDocument();
    expect(screen.getByText("該当するタスクはありません")).toBeInTheDocument();
  });

  it("空成功と区別し再試行できる", async () => {
    const onRetry = vi.fn();
    render(SearchResults, {
      query: "検索語",
      searchResultsByList: new Map(),
      isLoading: false,
      error: "検索結果を取得できませんでした。",
      onRetry,
      onGoToResult: vi.fn(),
    });
    expect(screen.getByRole("alert")).toHaveTextContent("取得できませんでした");
    expect(
      screen.queryByText("該当するタスクはありません"),
    ).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "再試行" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("URLを含む検索結果", () => {
  const url = "https://example.com/a";
  it.each([
    ["タイトル", { title: `資料 ${url}`, notes: "" }],
    ["タイトルのないメモ", { title: "", notes: `資料 ${url}` }],
  ])(
    "%sのリンクはタスクへ移動せず、リンク以外の押下で移動する",
    async (_, text) => {
      const onGoToResult = vi.fn();
      const { container } = render(SearchResults, {
        query: "資料",
        searchResultsByList: new Map([
          [
            3,
            {
              title: "仕事",
              tasks: [{ id: 7, status: "active", ...text } as SearchTaskResult],
            },
          ],
        ]),
        isLoading: false,
        onGoToResult,
      });
      const link = screen.getByRole("link", { name: url });
      expect(link).toHaveAttribute("href", url);
      expect(container.querySelector("button a, a button")).toBeNull();
      await fireEvent.click(link);
      expect(onGoToResult).not.toHaveBeenCalled();
      await fireEvent.click(
        screen.getByRole("button", { name: `資料 ${url}` }),
      );
      expect(onGoToResult).toHaveBeenCalledExactlyOnceWith(3, 7);
    },
  );
});
