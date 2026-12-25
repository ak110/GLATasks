import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import {
  isUserBusy,
  startEditedFieldTracking,
} from "#lib/client/ui/user-busy.ts";
import CalorieAutoRecordPanel from "./CalorieAutoRecordPanel.svelte";

vi.mock("#lib/client/request-start.ts", () => ({
  notifyRequestStarted: () => {},
  waitForRequestStart: () => Promise.resolve(),
}));

describe("CalorieAutoRecordPanel", () => {
  it("入力した追加欄は作業中とみなし、追加に成功して初期値へ戻ると作業中でなくなる", async () => {
    const stopTracking = startEditedFieldTracking();
    try {
      const onCreate = vi.fn().mockResolvedValue(undefined);
      render(CalorieAutoRecordPanel, {
        items: [{ id: 1, name: "食品" }],
        autoRecords: [],
        onCreate,
        onUpdate: vi.fn(),
        onDelete: vi.fn(),
      });
      const time = screen.getByLabelText("時刻") as HTMLInputElement;
      const item = screen.getByLabelText("品目") as HTMLInputElement;
      const quantity = screen.getByLabelText("数量") as HTMLInputElement;
      await fireEvent.input(time, { target: { value: "08:00" } });
      await fireEvent.input(item, { target: { value: "食品" } });
      await fireEvent.input(quantity, { target: { value: "3" } });
      expect(isUserBusy()).toBe(true);

      await fireEvent.click(
        screen.getByRole("button", { name: "自動記録を追加" }),
      );

      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          itemId: 1,
          quantity: 3,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      );
      await waitFor(() => expect(quantity.value).toBe("1"));
      expect(isUserBusy()).toBe(false);
    } finally {
      stopTracking();
    }
  });

  it("品目の誤りは欄へフォーカスを移して示し、別の行の編集へ持ち越さない", async () => {
    render(CalorieAutoRecordPanel, {
      items: [{ id: 1, name: "食品" }],
      autoRecords: [
        {
          id: 1,
          itemId: 1,
          itemName: "食品",
          timeOfDay: "08:00",
          quantity: 1,
          enabled: true,
        },
      ],
      onCreate: vi.fn(),
      onUpdate: vi.fn(),
      onDelete: vi.fn(),
    });
    const item = screen.getByLabelText("品目");
    await fireEvent.input(screen.getByLabelText("時刻"), {
      target: { value: "08:00" },
    });
    await fireEvent.input(item, { target: { value: "表にない" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "自動記録を追加" }),
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(item).toHaveFocus();

    await fireEvent.click(
      screen.getByRole("button", { name: /の自動記録の操作$/ }),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "編集" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
