import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";

import CalorieUnsavedList from "./CalorieUnsavedList.svelte";

it("保存できなかった入力は、確認してから選んだ1件だけを破棄する", async () => {
  const entries = ["朝食", "昼食"].map((label) => ({
    key: label,
    label,
    value: label,
  }));
  const onDismiss = vi.fn();
  render(CalorieUnsavedList, {
    entries,
    canRestore: true,
    onRetry: vi.fn(),
    onRestore: vi.fn(),
    onDismiss,
  });
  const open = async () => {
    await fireEvent.click(screen.getByRole("button", { name: "昼食を破棄" }));
    return within(screen.getByRole("dialog", { name: "入力の破棄" }));
  };

  await fireEvent.click(
    (await open()).getByRole("button", { name: "キャンセル" }),
  );
  expect(onDismiss).not.toHaveBeenCalled();
  await fireEvent.click((await open()).getByRole("button", { name: "破棄" }));
  expect(onDismiss).toHaveBeenCalledExactlyOnceWith(entries[1]);
});
