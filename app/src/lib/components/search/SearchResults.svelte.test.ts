import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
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
      screen.queryByText("該当するタスクがありません"),
    ).not.toBeInTheDocument();

    await rerender({ isLoading: false });
    expect(indicator).not.toBeInTheDocument();
    expect(screen.queryByText("検索中")).not.toBeInTheDocument();
    expect(screen.getByText("該当するタスクがありません")).toBeInTheDocument();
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
      screen.queryByText("該当するタスクがありません"),
    ).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "再試行" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
