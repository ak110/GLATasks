import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isUserBusy,
  startEditedFieldTracking,
} from "#lib/client/ui/user-busy.ts";
import CalorieRecordTable from "./CalorieRecordTable.svelte";

vi.mock("#lib/client/request-start.ts", () => ({
  notifyRequestStarted: () => {},
  waitForRequestStart: () => Promise.resolve(),
}));

const record = {
  id: 1,
  itemId: 2,
  itemName: "食品",
  itemKcal: 120,
  consumedAt: "2026-08-01T01:00:00.000Z",
  quantity: 2,
  totalKcal: 240,
  temporary: false,
};

const secondRecord = {
  ...record,
  id: 2,
  itemId: 3,
  itemName: "飲料水",
  itemKcal: 0,
  quantity: 1,
  totalKcal: 0,
};

function renderTable(overrides: Record<string, unknown> = {}) {
  return render(CalorieRecordTable, {
    items: [],
    records: [],
    windowOffset: 0,
    period: { startDate: "2026/07/03", endDate: "2026/08/01" },
    onWindowChange: vi.fn(),
    onCreate: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    filterKeywords: [],
    onClearFilter: vi.fn(),
    ...overrides,
  });
}

describe("CalorieRecordTable", () => {
  it("既定の日時がyyyy/MM/dd HH:mm形式として妥当である", () => {
    renderTable();

    const input = screen.getByLabelText("日時") as HTMLInputElement;
    expect(input).toHaveAttribute(
      "pattern",
      "[0-9]{4}/[0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2}",
    );
    expect(input.validity.patternMismatch).toBe(false);
  });

  describe("追加欄の日時の自動更新", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("分が変わると現在時刻へ更新し、手で修正した後は取消まで更新しない", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 9, 2, 12, 0, 30));
      renderTable();
      const datetime = screen.getByLabelText("日時") as HTMLInputElement;
      expect(datetime.value).toBe("2026/10/02 12:00");

      await vi.advanceTimersByTimeAsync(30_000);
      expect(datetime.value).toBe("2026/10/02 12:01");

      await fireEvent.input(datetime, {
        target: { value: "2026/10/01 08:00" },
      });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(datetime.value).toBe("2026/10/01 08:00");

      await fireEvent.click(screen.getByRole("button", { name: "取消" }));
      expect(datetime.value).toBe("2026/10/02 12:02");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(datetime.value).toBe("2026/10/02 12:03");
    });
  });

  it("一覧の日時はモバイルで年を省略して日付と時刻を2行に分け、広い画面で年を表示する", () => {
    const consumedAt = new Date(2026, 7, 1, 1).toISOString();
    renderTable({ records: [{ ...record, consumedAt: consumedAt }] });

    const mobile = screen.getByText("08/01").parentElement;
    expect(mobile).toHaveClass("roomy:hidden");
    expect(mobile).toHaveTextContent("08/0101:00");
    expect(screen.getByText("2026/08/01 01:00")).toHaveClass(
      "hidden",
      "roomy:inline",
    );
  });

  it("数量入力欄は0を下限とする", () => {
    renderTable();

    expect(screen.getByLabelText("数量")).toHaveAttribute("min", "0");
  });

  it("数量0の記録を追加できる", async () => {
    const onCreate = vi.fn();
    renderTable({ items: [{ id: 1, name: "食品", kcal: 120 }], onCreate });

    await fireEvent.input(screen.getByLabelText("品目"), {
      target: { value: "食品" },
    });
    await fireEvent.input(screen.getByLabelText("数量"), {
      target: { value: "0" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 1, quantity: 0 }),
    );
  });

  it("末尾の空白だけが違う品目があっても、入力した名前の品目へ記録する", async () => {
    const onCreate = vi.fn();
    renderTable({
      items: [
        { id: 1, name: "食品", kcal: 120 },
        { id: 2, name: "食品 ", kcal: 300 },
      ],
      onCreate,
    });

    await fireEvent.input(screen.getByLabelText("品目"), {
      target: { value: "食品 " },
    });
    await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 2 }),
    );
  });

  describe("夏時間のある地域", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    it("過去の日時の追加は、入力した日時の時差で送る", async () => {
      vi.stubEnv("TZ", "America/New_York");
      vi.useFakeTimers({ now: new Date("2026-07-15T12:00:00Z") });
      const onCreate = vi.fn();
      renderTable({ items: [{ id: 1, name: "食品", kcal: 120 }], onCreate });
      await fireEvent.input(screen.getByLabelText("日時"), {
        target: { value: "2026/01/15 08:00" },
      });
      await fireEvent.input(screen.getByLabelText("品目"), {
        target: { value: "食品" },
      });
      await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          consumedAt: "2026/01/15 08:00",
          tzOffsetMinutes: -300,
        }),
      );
    });

    it("2回ある時刻の2回目の記録は、数量だけを変えても時刻がずれない", async () => {
      vi.stubEnv("TZ", "America/New_York");
      vi.useFakeTimers({ now: new Date("2026-07-15T12:00:00Z") });
      const onUpdate = vi.fn();
      renderTable({
        items: [{ id: 2, name: "食品", kcal: 120 }],
        records: [{ ...record, consumedAt: "2026-11-01T06:30:00.000Z" }],
        onUpdate,
      });
      await fireEvent.click(
        screen.getByRole("button", { name: /の記録の操作$/ }),
      );
      await fireEvent.click(screen.getByRole("menuitem", { name: "編集" }));
      await fireEvent.input(screen.getByLabelText("数量"), {
        target: { value: "3" },
      });
      await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      expect(onUpdate.mock.calls[0][0]).toMatchObject({
        consumedAt: "2026/11/01 01:30",
        quantity: 3,
        tzOffsetMinutes: -300,
      });
    });
  });

  it("編集状態でなくても取消で入力欄を初期状態へ復元できる", async () => {
    renderTable();
    const datetime = screen.getByLabelText("日時") as HTMLInputElement;
    const item = screen.getByLabelText("品目") as HTMLInputElement;
    const quantity = screen.getByLabelText("数量") as HTMLInputElement;
    await fireEvent.input(datetime, { target: { value: "2026/08/01 01:00" } });
    await fireEvent.input(item, { target: { value: "食品" } });
    await fireEvent.input(quantity, { target: { value: "3" } });

    await fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(datetime.value).not.toBe("2026/08/01 01:00");
    expect(item.value).toBe("");
    expect(quantity.value).toBe("1");
  });

  it("入力した日時・数量は作業中とみなし、取消で初期値へ戻ると作業中でなくなる", async () => {
    const stopTracking = startEditedFieldTracking();
    try {
      renderTable();
      const datetime = screen.getByLabelText("日時") as HTMLInputElement;
      const quantity = screen.getByLabelText("数量") as HTMLInputElement;
      await fireEvent.input(datetime, {
        target: { value: "2026/08/01 01:00" },
      });
      await fireEvent.input(quantity, { target: { value: "3" } });
      expect(isUserBusy()).toBe(true);

      await fireEvent.click(screen.getByRole("button", { name: "取消" }));

      expect(quantity.value).toBe("1");
      expect(datetime.value).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
      expect(isUserBusy()).toBe(false);
    } finally {
      stopTracking();
    }
  });

  it("一時項目のコピーは同名の品目があっても一時項目のまま扱い、品目欄が空の間は案内せず、取消で引き継ぎを解除する", async () => {
    const onCreate = vi.fn();
    renderTable({
      items: [{ id: 1, name: "外食", kcal: 100 }],
      records: [
        {
          ...record,
          itemId: null,
          itemName: "外食",
          itemKcal: null,
          quantity: 850,
          totalKcal: 850,
          temporary: true,
        },
      ],
      onCreate,
    });

    expect(
      screen.getByRole("cell", { name: "一時項目のため数量欄は空欄" }),
    ).toBeInTheDocument();

    await fireEvent.click(
      screen.getByRole("button", { name: /の記録の操作$/ }),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "コピー" }));
    expect(screen.getByLabelText("kcal")).toHaveValue(850);
    await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ temporaryName: "外食", quantity: 850 }),
    );
    expect(onCreate.mock.calls[0][0]).not.toHaveProperty("itemId");

    await fireEvent.click(
      screen.getByRole("button", { name: /の記録の操作$/ }),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "コピー" }));
    await fireEvent.input(screen.getByLabelText("品目"), {
      target: { value: "" },
    });
    expect(
      screen.queryByTestId("calorie-record-temporary-notice"),
    ).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await fireEvent.input(screen.getByLabelText("品目"), {
      target: { value: "外食" },
    });
    expect(screen.getByLabelText("数量")).toBeInTheDocument();
    expect(
      screen.queryByTestId("calorie-record-temporary-notice"),
    ).not.toBeInTheDocument();
  });

  it("行の操作メニューからコピーと削除を実行できる", async () => {
    const onDelete = vi.fn();
    renderTable({
      items: [{ id: 2, name: "食品", kcal: 120 }],
      records: [record],
      onDelete,
    });

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await fireEvent.click(
      screen.getByRole("button", { name: /の記録の操作$/ }),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "コピー" }));

    expect((screen.getByLabelText("品目") as HTMLInputElement).value).toBe(
      "食品",
    );
    expect((screen.getByLabelText("数量") as HTMLInputElement).value).toBe("2");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await fireEvent.click(
      screen.getByRole("button", { name: /の記録の操作$/ }),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "削除" }));

    expect(onDelete).toHaveBeenCalledWith(record);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("検索語を全て品目名に含む記録だけを表示し、該当が無ければ該当なしの文面を表示する", async () => {
    const { rerender } = renderTable({
      records: [record, secondRecord],
      filterKeywords: ["飲料", "水"],
    });

    const rows = screen.getAllByTestId("calorie-record-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("飲料水");

    await rerender({ filterKeywords: ["食品", "水"] });

    expect(screen.queryAllByTestId("calorie-record-row")).toHaveLength(0);
    expect(screen.getByText("該当する記録はありません")).toBeInTheDocument();
    expect(
      screen.queryByText("この期間の記録はありません"),
    ).not.toBeInTheDocument();
  });

  it("記録が0件でも取得期間と空状態を表示する", () => {
    renderTable();

    expect(screen.getByTestId("calorie-record-period")).toHaveTextContent(
      "2026/07/03〜2026/08/01",
    );
    expect(screen.getByText("この期間の記録はありません")).toBeInTheDocument();
  });

  it("取得上限では先に戻れず、次の期間には移動できる", async () => {
    const onWindowChange = vi.fn();
    renderTable({ windowOffset: 120, onWindowChange });

    const previous = screen.getByRole("button", { name: "前の30日" });
    expect(previous).toBeDisabled();
    previous.click();
    expect(onWindowChange).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: "次の30日" }));
    expect(onWindowChange).toHaveBeenCalledExactlyOnceWith(119);
  });

  it("検索を解除してもフォーカスがBODYへ戻らず、記録側の品目欄へ移る", async () => {
    const onClearFilter = vi.fn();
    const { rerender } = renderTable({
      records: [record, secondRecord],
      filterKeywords: ["飲料"],
      onClearFilter,
    });

    const clearButton = screen.getByRole("button", { name: "検索を解除" });
    clearButton.focus();
    await fireEvent.click(clearButton);
    expect(onClearFilter).toHaveBeenCalledOnce();

    await rerender({ filterKeywords: [] });
    expect(
      screen.queryByTestId("calorie-filter-status"),
    ).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByLabelText("品目")).toHaveFocus();
  });
});
