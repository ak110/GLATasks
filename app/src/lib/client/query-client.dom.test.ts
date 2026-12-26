import { MutationObserver } from "@tanstack/svelte-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "#lib/client/query-client.ts";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";

vi.mock("#lib/client/trpc.ts", () => ({ trpc: {} }));
vi.mock("#lib/client/operation-error-notice.ts", () => ({
  shouldNotifyFailure: vi.fn(async () => true),
}));
vi.mock("#lib/client/ui/toast-store.svelte.ts", () => ({
  showErrorToast: vi.fn(),
  dismissToast: vi.fn(),
}));

beforeEach(() => vi.mocked(showErrorToast).mockClear());
afterEach(() => {
  document.body.innerHTML = "";
  queryClient.clear();
});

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
