import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import Toast from "#lib/components/ui/Toast.svelte";
vi.mock("#lib/client/ui/notification-layer.ts", () => ({
  dialogNoticeLayer: () => undefined,
}));

import {
  getToastDurationMs,
  getToasts,
  showErrorToast,
  dismissToast,
} from "./toast-store.svelte";

afterEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
});

describe("getToastDurationMs", () => {
  it.each([
    { length: 0, expected: 5000 },
    { length: 33, expected: 5000 },
    { length: 34, expected: 5100 },
    { length: 100, expected: 15000 },
  ])("$length 文字は $expected ミリ秒", ({ length, expected }) => {
    expect(getToastDurationMs("あ".repeat(length))).toBe(expected);
  });
});

describe("showErrorToast", () => {
  it("発行idで自身の通知だけを消し、他の通知と自動消去を保つ", async () => {
    vi.useFakeTimers();
    render(Toast);
    const first = showErrorToast("Query Aの失敗");
    const second = showErrorToast("mutationの失敗");
    await tick();
    expect(screen.getAllByTestId("toast-error")).toHaveLength(2);
    expect(first).toBeTypeOf("number");
    expect(second).not.toBe(first);
    dismissToast(first);
    await tick();
    expect(screen.queryByText("Query Aの失敗")).not.toBeInTheDocument();
    expect(screen.getByText("mutationの失敗")).toBeVisible();
    vi.advanceTimersByTime(5000);
    await tick();
    expect(screen.queryByTestId("toast-error")).not.toBeInTheDocument();
  });
  it("同じ文の通知は1つにまとめ、最後の失敗から数えて消す", async () => {
    vi.useFakeTimers();
    render(Toast);
    showErrorToast("保存失敗");
    await tick();
    const first = screen.getByTestId("toast-error");
    vi.advanceTimersByTime(4000);
    showErrorToast("保存失敗");
    await tick();
    expect(screen.getAllByTestId("toast-error")).toHaveLength(1);
    expect(screen.getByTestId("toast-error")).not.toBe(first);
    vi.advanceTimersByTime(4999);
    await tick();
    expect(screen.getByTestId("toast-error")).toBeVisible();
    vi.advanceTimersByTime(1);
    await tick();
    expect(screen.queryByTestId("toast-error")).not.toBeInTheDocument();
  });
  it("同じ文の通知は✕で全部閉じ、文の違う通知は残す", async () => {
    render(Toast);
    showErrorToast("保存失敗");
    showErrorToast("取得失敗");
    showErrorToast("保存失敗");
    await tick();
    const saved = screen.getByText("保存失敗").closest('[role="alert"]')!;
    saved.querySelector("button")!.click();
    await tick();
    expect(screen.queryByText("保存失敗")).not.toBeInTheDocument();
    expect(screen.getByText("取得失敗")).toBeVisible();
  });
  it.each(["先", "後"])(
    "%sに出た取得の失敗を取り消しても、同じ文の操作の失敗は残す",
    async (order) => {
      render(Toast);
      const ids = [showErrorToast("通信失敗"), showErrorToast("通信失敗")];
      dismissToast(ids[order === "先" ? 0 : 1]);
      await tick();
      expect(screen.getAllByText("通信失敗")).toHaveLength(1);
    },
  );
  it("長い文面は5秒を過ぎても表示を保ち、文面に応じた時間で消える", () => {
    vi.useFakeTimers();
    const message = "あ".repeat(100);
    showErrorToast(message);
    vi.advanceTimersByTime(5000);
    expect(getToasts().map((toast) => toast.message)).toContain(message);
    vi.advanceTimersByTime(10_000);
    expect(getToasts().map((toast) => toast.message)).not.toContain(message);
  });
  it("手動消去でも自動消去でも onDismiss が1回だけ呼ばれる", () => {
    vi.useFakeTimers();
    const onManualDismiss = vi.fn();
    const onAutoDismiss = vi.fn();
    const id = showErrorToast("手動消去", { onDismiss: onManualDismiss });
    showErrorToast("自動消去", { onDismiss: onAutoDismiss });

    dismissToast(id);
    dismissToast(id);
    expect(onManualDismiss).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5000);
    expect(onAutoDismiss).toHaveBeenCalledTimes(1);
  });
});
