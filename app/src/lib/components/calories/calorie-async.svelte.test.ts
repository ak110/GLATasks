import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftUser } from "#lib/client/ui/drafts.svelte.ts";
import CalorieRecordTable from "./CalorieRecordTable.svelte";
import CalorieItemTable from "./CalorieItemTable.svelte";
import CalorieAutoRecordPanel from "./CalorieAutoRecordPanel.svelte";
import CalorieCsvControls from "./CalorieCsvControls.svelte";
import CalorieBulkControls from "./CalorieBulkControls.svelte";

const requestStart = vi.hoisted(() => ({
  wait: (): Promise<void> => Promise.resolve(),
}));
vi.mock("#lib/client/request-start.ts", () => ({
  notifyRequestStarted: () => {},
  waitForRequestStart: () => requestStart.wait(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const period = { startDate: "2026/07/03", endDate: "2026/08/01" };
const items = [
  {
    id: 1,
    name: "食品",
    kcal: 120,
    note: "",
    recordCount: 0,
    autoRecordCount: 0,
  },
  {
    id: 2,
    name: "飲料",
    kcal: 60,
    note: "",
    recordCount: 0,
    autoRecordCount: 0,
  },
];
const records = items.map((item) => ({
  id: item.id,
  itemId: item.id,
  itemName: item.name,
  itemKcal: item.kcal,
  consumedAt: "2026-08-01T01:00:00.000Z",
  quantity: 2,
  totalKcal: item.kcal * 2,
  temporary: false,
}));
const autoRecords = items.map((item) => ({
  id: item.id,
  itemId: item.id,
  itemName: item.name,
  timeOfDay: "08:00",
  quantity: 1,
  enabled: true,
}));
async function editRow(menu: string, index: number) {
  await fireEvent.click(
    screen.getAllByRole("button", { name: new RegExp(`の${menu}$`) })[index],
  );
  await fireEvent.click(screen.getByRole("menuitem", { name: "編集" }));
}

beforeEach(() => {
  localStorage.clear();
  setDraftUser(1);
});
afterEach(() => {
  setDraftUser(undefined);
  localStorage.clear();
});

describe("カロリーの非同期フォーム", () => {
  it.each(["記録", "品目", "自動記録"])(
    "%sの編集を開いて閉じても、保存しても、追加欄の書きかけを残す",
    async (kind) => {
      const common = {
        items,
        onCreate: vi.fn(),
        onUpdate: vi.fn(() => Promise.resolve()),
        onDelete: vi.fn(),
      };
      const filter = { filterKeywords: [], onClearFilter: vi.fn() };
      const renderPanel = () =>
        kind === "記録"
          ? render(CalorieRecordTable, {
              ...common,
              ...filter,
              records,
              windowOffset: 0,
              period,
              onWindowChange: vi.fn(),
            })
          : kind === "品目"
            ? render(CalorieItemTable, { ...common, ...filter })
            : render(CalorieAutoRecordPanel, { ...common, autoRecords });
      const view = renderPanel();
      const added = kind === "記録" ? "飲料" : "追加中の名前";
      const name = () =>
        screen.getByLabelText(kind === "品目" ? "品目名" : "品目");
      const amount = () =>
        screen.getByLabelText(kind === "品目" ? "kcal" : "数量");
      await fireEvent.input(name(), { target: { value: added } });
      await fireEvent.input(amount(), { target: { value: "7" } });

      await editRow(`${kind}の操作`, 0);
      expect(name()).toHaveValue("食品");
      await fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
      expect(name()).toHaveValue(added);
      await editRow(`${kind}の操作`, 0);
      await fireEvent.input(amount(), { target: { value: "5" } });
      await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(name()).toHaveValue(added);
      expect(amount()).toHaveValue(7);
      await waitFor(() => expect(localStorage).toHaveLength(1));

      view.unmount();
      renderPanel();
      expect(name()).toHaveValue("");
      await fireEvent.click(
        screen.getByRole("button", { name: "前回の書きかけを戻す" }),
      );
      expect(name()).toHaveValue(added);
      expect(amount()).toHaveValue(7);
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの追加は送信を始めてから入力欄を空ける",
    async (kind) => {
      const label = kind === "品目" ? "品目名" : "品目";
      let valueAtSend: string | undefined;
      const onCreate = vi.fn(() => {
        valueAtSend = (screen.getByLabelText(label) as HTMLInputElement).value;
        return Promise.resolve();
      });
      if (kind === "記録")
        render(CalorieRecordTable, {
          items,
          records: [],
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords: [],
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
        });
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: "食品" },
      });
      if (kind === "品目")
        await fireEvent.input(screen.getByLabelText("kcal"), {
          target: { value: "120" },
        });
      if (kind === "自動記録")
        await fireEvent.input(screen.getByLabelText("時刻"), {
          target: { value: "08:30" },
        });
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await waitFor(() => expect(screen.getByLabelText(label)).toHaveValue(""));
      expect(valueAtSend).toBe("食品");
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの同じ行への変更は、先の変更の完了後に送り、最後の入力を最後に保存する",
    async (kind) => {
      const first = deferred<void>();
      const onUpdate = vi
        .fn<(input: unknown) => Promise<void>>()
        .mockImplementationOnce(() => first.promise)
        .mockImplementation(() => Promise.resolve());
      if (kind === "記録")
        render(CalorieRecordTable, {
          items,
          records,
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
          onCreate: vi.fn(),
          onUpdate,
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate: vi.fn(),
          onUpdate,
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords,
          onCreate: vi.fn(),
          onUpdate,
          onDelete: vi.fn(),
        });
      const field =
        kind === "品目" ? "kcal" : kind === "記録" ? "数量" : "数量";
      for (const value of ["3", "4"]) {
        await editRow(`${kind}の操作`, 0);
        await fireEvent.input(screen.getByLabelText(field), {
          target: { value },
        });
        await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      }
      expect(onUpdate).toHaveBeenCalledOnce();
      first.resolve();
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
      const key = kind === "品目" ? "kcal" : "quantity";
      expect(
        onUpdate.mock.calls.map(
          ([input]) => (input as Record<string, unknown>)[key],
        ),
      ).toEqual([3, 4]);
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの追加の送出を待つ間に入力を書き換えたら、入力欄を空けない",
    async (kind) => {
      const label = kind === "品目" ? "品目名" : "品目";
      const started = deferred<void>();
      requestStart.wait = () => started.promise;
      const onCreate = vi.fn(() => new Promise<void>(() => {}));
      try {
        if (kind === "記録")
          render(CalorieRecordTable, {
            items,
            records: [],
            windowOffset: 0,
            period,
            onWindowChange: vi.fn(),
            onCreate: onCreate,
            onUpdate: vi.fn(),
            onDelete: vi.fn(),
            filterKeywords: [],
            onClearFilter: vi.fn(),
          });
        else if (kind === "品目")
          render(CalorieItemTable, {
            items,
            onCreate: onCreate,
            onUpdate: vi.fn(),
            onDelete: vi.fn(),
            filterKeywords: [],
            onClearFilter: vi.fn(),
          });
        else
          render(CalorieAutoRecordPanel, {
            items,
            autoRecords: [],
            onCreate: onCreate,
            onUpdate: vi.fn(),
            onDelete: vi.fn(),
          });
        await fireEvent.input(screen.getByLabelText(label), {
          target: { value: "食品" },
        });
        if (kind === "品目")
          await fireEvent.input(screen.getByLabelText("kcal"), {
            target: { value: "120" },
          });
        if (kind === "自動記録")
          await fireEvent.input(screen.getByLabelText("時刻"), {
            target: { value: "08:30" },
          });
        await fireEvent.click(
          screen.getByRole("button", { name: `${kind}を追加` }),
        );
        expect(onCreate).toHaveBeenCalledOnce();
        await fireEvent.input(screen.getByLabelText(label), {
          target: { value: "飲料" },
        });
        started.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(screen.getByLabelText(label)).toHaveValue("飲料");
      } finally {
        requestStart.wait = () => Promise.resolve();
      }
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの古い変更が失敗しても、後から送った値を戻さず再送信の対象にも残さない",
    async (kind) => {
      const first = deferred<void>();
      const onUpdate = vi
        .fn<(input: unknown) => Promise<void>>()
        .mockImplementationOnce(() =>
          first.promise.then(() => Promise.reject(new Error("失敗"))),
        )
        .mockImplementation(() => Promise.resolve());
      if (kind === "記録")
        render(CalorieRecordTable, {
          items,
          records: records,
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
          onCreate: vi.fn(),
          onUpdate: (input) => onUpdate(input),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate: vi.fn(),
          onUpdate: onUpdate,
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords: autoRecords,
          onCreate: vi.fn(),
          onUpdate: onUpdate,
          onDelete: vi.fn(),
        });
      const field = kind === "品目" ? "kcal" : "数量";
      for (const value of ["3", "4"]) {
        await editRow(`${kind}の操作`, 0);
        await fireEvent.input(screen.getByLabelText(field), {
          target: { value },
        });
        await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      }
      first.resolve();
      await waitFor(() => {
        expect(onUpdate).toHaveBeenCalledWith(
          expect.objectContaining(
            kind === "品目" ? { kcal: 4 } : { quantity: 4 },
          ),
        );
        expect(screen.queryByTestId("calorie-unsaved")).not.toBeInTheDocument();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの変更の応答を待たずに編集画面を閉じ、別の編集を受け付ける",
    async (kind) => {
      const save = deferred<void>();
      const onUpdate = vi.fn(() => save.promise);
      if (kind === "記録")
        render(CalorieRecordTable, {
          items,
          records,
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
          onCreate: vi.fn(),
          onUpdate,
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate: vi.fn(),
          onUpdate,
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords,
          onCreate: vi.fn(),
          onUpdate,
          onDelete: vi.fn(),
        });
      await editRow(`${kind}の操作`, 0);
      await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      expect(onUpdate).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.getByText(`${kind}を保存中`).closest("[aria-live]"),
      ).not.toBeNull();
      expect(screen.getByTestId("busy-indicator")).toBeInTheDocument();
      await editRow(`${kind}の操作`, 1);
      expect(
        within(screen.getByRole("dialog", { name: `${kind}の編集` })).getByRole(
          "button",
          { name: "保存" },
        ),
      ).toBeEnabled();
      save.resolve();
      await waitFor(() =>
        expect(screen.queryByTestId("busy-indicator")).not.toBeInTheDocument(),
      );
      expect(
        screen.getByRole("dialog", { name: `${kind}の編集` }),
      ).toBeInTheDocument();
      expect(
        screen.getByLabelText(kind === "品目" ? "品目名" : "品目"),
      ).toHaveValue("飲料");
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの変更の保存に失敗したら入力を戻し、閉じて開き直してもボタンで戻せる",
    async (kind) => {
      const onUpdate = vi.fn(() => Promise.reject(new Error("失敗")));
      const common = { items, onCreate: vi.fn(), onUpdate, onDelete: vi.fn() };
      const filter = { filterKeywords: [], onClearFilter: vi.fn() };
      if (kind === "記録")
        render(CalorieRecordTable, {
          ...common,
          ...filter,
          records,
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, { ...common, ...filter });
      else render(CalorieAutoRecordPanel, { ...common, autoRecords });
      const field = kind === "品目" ? "kcal" : "数量";
      await editRow(`${kind}の操作`, 0);
      await fireEvent.input(screen.getByLabelText(field), {
        target: { value: "3" },
      });
      await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      const restored = await screen.findByRole("dialog", {
        name: `${kind}の編集`,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.getByLabelText(field)).toHaveValue(3);
      await fireEvent.click(
        within(restored).getByRole("button", { name: "閉じる" }),
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await editRow(`${kind}の操作`, 0);
      expect(screen.getByLabelText(field)).not.toHaveValue(3);
      await fireEvent.click(
        screen.getByRole("button", { name: "前回の書きかけを戻す" }),
      );
      expect(screen.getByLabelText(field)).toHaveValue(3);
      await fireEvent.click(screen.getByRole("button", { name: "閉じる" }));

      await editRow(`${kind}の操作`, 1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの書きかけを戻さずに保存して失敗しても、書きかけを残す",
    async (kind) => {
      const onUpdate = vi.fn(() => Promise.reject(new Error("失敗")));
      const common = { items, onCreate: vi.fn(), onUpdate, onDelete: vi.fn() };
      const filter = { filterKeywords: [], onClearFilter: vi.fn() };
      if (kind === "記録")
        render(CalorieRecordTable, {
          ...common,
          ...filter,
          records,
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, { ...common, ...filter });
      else render(CalorieAutoRecordPanel, { ...common, autoRecords });
      const field = kind === "品目" ? "kcal" : "数量";
      await editRow(`${kind}の操作`, 0);
      await fireEvent.input(screen.getByLabelText(field), {
        target: { value: "3" },
      });
      await fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
      await editRow(`${kind}の操作`, 0);
      await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(localStorage).toHaveLength(1);
      await fireEvent.click(
        screen.getByRole("button", { name: "前回の書きかけを戻す" }),
      );
      expect(screen.getByLabelText(field)).toHaveValue(3);
    },
  );

  it("送信後に書き換えた追加入力を残し、同じ送信を重複しない", async () => {
    const save = deferred<void>();
    const onCreate = vi.fn(() => save.promise);
    render(CalorieRecordTable, {
      items,
      records: [],
      windowOffset: 0,
      period,
      onWindowChange: vi.fn(),
      onCreate,
      onUpdate: vi.fn(),
      onDelete: vi.fn(),
      filterKeywords: [],
      onClearFilter: vi.fn(),
    });
    await fireEvent.input(screen.getByLabelText("品目"), {
      target: { value: "食品" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));
    expect(screen.getByLabelText("品目")).toHaveValue("");
    await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));
    await fireEvent.input(screen.getByLabelText("品目"), {
      target: { value: "飲料" },
    });
    save.resolve();
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(screen.getByLabelText("品目")).toHaveValue("飲料");
  });

  it("記録CSVの確認を連打しても一度だけ取り込む", async () => {
    const save = deferred<{ added: number }>();
    const onImportRecords = vi.fn(() => save.promise);
    render(CalorieCsvControls, {
      items,
      onImportItems: vi.fn(),
      onImportRecords,
      onExportRecords: vi.fn(),
    });
    const file = new File([], "records.csv");
    Object.defineProperty(file, "text", {
      value: async () => "日時,品目,数量\r\n2026/08/01 12:00,食品,1\r\n",
    });
    await fireEvent.change(screen.getByTestId("calorie-records-import"), {
      target: { files: [file] },
    });
    const confirm = await screen.findByRole("button", { name: "取り込む" });
    await fireEvent.click(confirm);
    await fireEvent.click(confirm);
    save.resolve({ added: 1 });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("記録を1件追加"),
    );
    expect(onImportRecords).toHaveBeenCalledOnce();
  });

  it("一括削除の確認を連打しても一度だけ削除する", async () => {
    const save = deferred<{ deleted: number }>();
    const onBulkDelete = vi.fn(() => save.promise);
    render(CalorieBulkControls, { items, onBulkCreate: vi.fn(), onBulkDelete });
    const form = screen.getByTestId("calorie-bulk-delete-form");
    await fireEvent.input(within(form).getByLabelText("開始日"), {
      target: { value: "2026-08-01" },
    });
    await fireEvent.input(within(form).getByLabelText("終了日"), {
      target: { value: "2026-08-02" },
    });
    await fireEvent.input(within(form).getByLabelText("品目"), {
      target: { value: "食品" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "一括削除" }));
    const confirm = screen.getByRole("button", { name: "削除" });
    await fireEvent.click(confirm);
    await fireEvent.click(confirm);
    save.resolve({ deleted: 2 });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("2件の記録を削除"),
    );
    expect(onBulkDelete).toHaveBeenCalledOnce();
  });
});

describe("保存対象と確認対象の寿命", () => {
  it.each([
    ["記録", false],
    ["品目", false],
    ["自動記録", false],
    ["記録", true],
    ["品目", true],
    ["自動記録", true],
  ] as const)(
    "%sの追加に失敗したとき、次の入力を始めていなければ送信した値を戻す（次の入力あり=%s）",
    async (kind, typedNext) => {
      const save = deferred<void>();
      const onCreate = vi.fn((): Promise<void> =>
        save.promise.then(() => Promise.reject(new Error("失敗"))),
      );
      if (kind === "記録")
        render(CalorieRecordTable, {
          items,
          records: [],
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords: [],
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
        });
      const label = kind === "品目" ? "品目名" : "品目";
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: "食品" },
      });
      if (kind === "品目")
        await fireEvent.input(screen.getByLabelText("kcal"), {
          target: { value: "120" },
        });
      if (kind === "自動記録")
        await fireEvent.input(screen.getByLabelText("時刻"), {
          target: { value: "08:30" },
        });
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      expect(onCreate).toHaveBeenCalledOnce();
      expect(screen.getByLabelText(label)).toHaveValue("");
      if (typedNext)
        await fireEvent.input(screen.getByLabelText(label), {
          target: { value: "飲料" },
        });
      save.resolve();
      await waitFor(() =>
        expect(screen.queryByTestId("busy-indicator")).not.toBeInTheDocument(),
      );
      expect(screen.getByLabelText(label)).toHaveValue(
        typedNext ? "飲料" : "食品",
      );
      if (!typedNext) {
        expect(screen.queryByTestId("calorie-unsaved")).not.toBeInTheDocument();
        return;
      }
      const failedLabel = kind === "自動記録" ? "08:30 食品" : "食品";
      expect(screen.getByTestId("calorie-unsaved")).toHaveTextContent(
        `${failedLabel}を保存できませんでした`,
      );
      expect(
        screen.getByRole("button", { name: /を入力欄へ戻す$/ }),
      ).toBeDisabled();
      onCreate.mockImplementationOnce(() => Promise.resolve());
      await fireEvent.click(
        screen.getByRole("button", { name: `${failedLabel}を再送信` }),
      );
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
      expect(onCreate.mock.calls[1]).toEqual(onCreate.mock.calls[0]);
      await waitFor(() =>
        expect(screen.queryByTestId("calorie-unsaved")).not.toBeInTheDocument(),
      );
      expect(screen.getByLabelText(label)).toHaveValue("飲料");
    },
  );

  it.each(["記録", "品目", "自動記録"])(
    "%sの戻せなかった送信は、入力欄が空の時だけ入力欄へ戻せる",
    async (kind) => {
      const first = deferred<void>();
      const onCreate = vi.fn((): Promise<void> =>
        first.promise.then(() => Promise.reject(new Error("失敗"))),
      );
      if (kind === "記録")
        render(CalorieRecordTable, {
          items,
          records: [],
          windowOffset: 0,
          period,
          onWindowChange: vi.fn(),
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords: [],
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
        });
      const label = kind === "品目" ? "品目名" : "品目";
      const fill = async () => {
        await fireEvent.input(screen.getByLabelText(label), {
          target: { value: "食品" },
        });
        if (kind === "品目")
          await fireEvent.input(screen.getByLabelText("kcal"), {
            target: { value: "120" },
          });
        if (kind === "自動記録")
          await fireEvent.input(screen.getByLabelText("時刻"), {
            target: { value: "08:30" },
          });
      };
      await fill();
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await fill();
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      first.resolve();
      await waitFor(() =>
        expect(screen.getAllByRole("button", { name: /を破棄$/ })).toHaveLength(
          1,
        ),
      );
      expect(screen.getByLabelText(label)).toHaveValue("食品");
      expect(
        screen.getByRole("button", { name: /を入力欄へ戻す$/ }),
      ).toBeDisabled();
      onCreate.mockImplementationOnce(() => Promise.resolve());
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await waitFor(() => expect(screen.getByLabelText(label)).toHaveValue(""));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /を入力欄へ戻す$/ }),
        ).toBeEnabled(),
      );
      await fireEvent.click(
        screen.getByRole("button", { name: /を入力欄へ戻す$/ }),
      );
      expect(screen.queryByTestId("calorie-unsaved")).not.toBeInTheDocument();
      expect(screen.getByLabelText(label)).toHaveValue("食品");
    },
  );

  it.each(["品目", "自動記録"])(
    "%sの同じフォームを書き換えても古い成功で消去しない",
    async (kind) => {
      const save = deferred<void>();
      const onCreate = vi.fn(() => save.promise);
      if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords,
          onCreate,
          onUpdate: vi.fn(),
          onDelete: vi.fn(),
        });
      const label = kind === "品目" ? "品目名" : "品目";
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: "食品" },
      });
      await fireEvent.input(
        screen.getByLabelText(kind === "品目" ? "kcal" : "時刻"),
        { target: { value: kind === "品目" ? "120" : "08:30" } },
      );
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: "飲料" },
      });
      save.resolve();
      await waitFor(() =>
        expect(screen.queryByTestId("busy-indicator")).not.toBeInTheDocument(),
      );
      expect(onCreate).toHaveBeenCalledOnce();
      expect(screen.getByLabelText(label)).toHaveValue("飲料");
    },
  );

  it.each(["品目", "自動記録"])(
    "%sの削除中に開いた別の確認を閉じない",
    async (kind) => {
      const save = deferred<void>();
      const onDelete = vi.fn(() => save.promise);
      if (kind === "品目")
        render(CalorieItemTable, {
          items,
          onCreate: vi.fn(),
          onUpdate: vi.fn(),
          onDelete,
          filterKeywords: [],
          onClearFilter: vi.fn(),
        });
      else
        render(CalorieAutoRecordPanel, {
          items,
          autoRecords,
          onCreate: vi.fn(),
          onUpdate: vi.fn(),
          onDelete,
        });
      await fireEvent.click(
        screen.getAllByRole("button", {
          name: new RegExp(`の${kind}の操作$`),
        })[0],
      );
      await fireEvent.click(screen.getByRole("menuitem", { name: "削除" }));
      await fireEvent.click(screen.getByRole("button", { name: "削除" }));
      await fireEvent.click(
        screen.getByRole("button", { name: "確認を閉じる" }),
      );
      await fireEvent.click(
        screen.getAllByRole("button", {
          name: new RegExp(`の${kind}の操作$`),
        })[1],
      );
      await fireEvent.click(screen.getByRole("menuitem", { name: "削除" }));
      expect(screen.getByRole("button", { name: "キャンセル" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
      save.resolve();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "削除" })).not.toBeDisabled(),
      );
      expect(
        screen.getByRole("dialog", { name: `${kind}の削除` }),
      ).toHaveTextContent("飲料");
      expect(onDelete).toHaveBeenCalledExactlyOnceWith(1);
    },
  );

  it.each([false, true])(
    "保存や変換が失敗した後も今回の変換内容を送る（一時項目=%s）",
    async (temporary) => {
      const onUpdate = vi
        .fn()
        .mockRejectedValueOnce(new Error("保存失敗"))
        .mockRejectedValueOnce(new Error("変換失敗"))
        .mockResolvedValue(undefined);
      const { rerender } = render(CalorieRecordTable, {
        items,
        records: [
          {
            ...records[0],
            temporary,
            itemId: temporary ? null : 1,
            itemKcal: temporary ? null : 120,
          },
        ],
        period,
        windowOffset: 0,
        onWindowChange: vi.fn(),
        onCreate: vi.fn(),
        onUpdate,
        onDelete: vi.fn(),
        filterKeywords: [],
        onClearFilter: vi.fn(),
      });
      await editRow("記録の操作", 0);
      await fireEvent.click(screen.getByRole("button", { name: "保存" }));
      for (const quantity of [3, 4]) {
        await fireEvent.click(
          await screen.findByRole("button", {
            name: temporary ? "通常項目に変換" : "一時項目に変換",
          }),
        );
        if (temporary)
          await fireEvent.input(screen.getByLabelText("数量"), {
            target: { value: String(quantity) },
          });
        await fireEvent.click(screen.getByRole("button", { name: "変換" }));
        await waitFor(() =>
          expect(onUpdate).toHaveBeenLastCalledWith(
            expect.objectContaining(
              temporary
                ? { itemId: 1, quantity }
                : {
                    temporaryName: "食品",
                    quantity: quantity === 3 ? 240 : 300,
                  },
            ),
            expect.anything(),
          ),
        );
        if (quantity === 3)
          await rerender({ items: [{ ...items[0], kcal: 150 }] });
      }
    },
  );
  it.each([false, true])(
    "変換確認の送信を固定し新しい編集を保持する（一時項目=%s）",
    async (temporary) => {
      const save = deferred<void>();
      const onUpdate = vi.fn(() => save.promise);
      render(CalorieRecordTable, {
        items,
        records: [
          {
            ...records[0],
            temporary,
            itemId: temporary ? null : 1,
            itemKcal: temporary ? null : 120,
          },
          records[1],
        ],
        windowOffset: 0,
        period,
        onWindowChange: vi.fn(),
        onCreate: vi.fn(),
        onUpdate,
        onDelete: vi.fn(),
        filterKeywords: [],
        onClearFilter: vi.fn(),
      });
      await editRow("記録の操作", 0);
      await fireEvent.click(
        screen.getByRole("button", {
          name: temporary ? "通常項目に変換" : "一時項目に変換",
        }),
      );
      const dialog = screen.getByRole("dialog", {
        name: temporary ? "通常項目への変換" : "一時項目への変換",
      });
      expect(dialog).toHaveTextContent("食品");
      const confirm = within(dialog).getByRole("button", { name: "変換" });
      await fireEvent.click(confirm);
      await fireEvent.click(confirm);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.getByText("記録を保存中").closest("[aria-live]"),
      ).not.toBeNull();
      expect(onUpdate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining(
          temporary
            ? { recordId: 1, itemId: 1, quantity: 1 }
            : { recordId: 1, temporaryName: "食品", quantity: 240 },
        ),
        expect.objectContaining({
          record: expect.objectContaining({ id: 1, temporary }),
        }),
      );
      await editRow("記録の操作", 1);
      save.resolve();
      await waitFor(() =>
        expect(screen.queryByTestId("busy-indicator")).not.toBeInTheDocument(),
      );
      expect(screen.getByLabelText("品目")).toHaveValue("飲料");
    },
  );
});

describe("保存されたのに応答を受け取れなかった追加", () => {
  function setup(kind: string) {
    const onCreate = vi.fn((input: { requestId?: string }) => {
      void input;
      return Promise.reject(new Error("失敗"));
    });
    const label = kind === "品目" ? "品目名" : "品目";
    const name = kind === "品目" ? "新品目" : "食品";
    const common = { onCreate, onUpdate: vi.fn(), onDelete: vi.fn() };
    if (kind === "記録")
      render(CalorieRecordTable, {
        items,
        records: [],
        windowOffset: 0,
        period,
        onWindowChange: vi.fn(),
        filterKeywords: [],
        onClearFilter: vi.fn(),
        ...common,
      });
    else if (kind === "品目")
      render(CalorieItemTable, {
        items,
        filterKeywords: [],
        onClearFilter: vi.fn(),
        ...common,
      });
    else render(CalorieAutoRecordPanel, { items, autoRecords: [], ...common });
    const fill = async () => {
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: name },
      });
      if (kind === "品目")
        await fireEvent.input(screen.getByLabelText("kcal"), {
          target: { value: "120" },
        });
      if (kind === "自動記録")
        await fireEvent.input(screen.getByLabelText("時刻"), {
          target: { value: "08:30" },
        });
    };
    const failedLabel = kind === "自動記録" ? `08:30 ${name}` : name;
    return { onCreate, label, fill, failedLabel };
  }

  it.each(["記録", "品目", "自動記録"])(
    "%sの再送信と入力欄へ戻した内容の送り直しは、最初の送信と同じ要求IDで送り、新しい追加は別の要求IDで送る",
    async (kind) => {
      const { onCreate, label, fill, failedLabel } = setup(kind);
      const first = deferred<void>();
      onCreate.mockImplementationOnce(() =>
        first.promise.then(() => Promise.reject(new Error("失敗"))),
      );
      await fill();
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: "飲料" },
      });
      first.resolve();
      await fireEvent.click(
        await screen.findByRole("button", { name: `${failedLabel}を再送信` }),
      );
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
      await fireEvent.input(screen.getByLabelText(label), {
        target: { value: "" },
      });
      await fill();
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await waitFor(() =>
        expect(screen.getByLabelText(label)).not.toHaveValue(""),
      );
      await fireEvent.click(
        screen.getByRole("button", { name: `${kind}を追加` }),
      );
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(4));
      const ids = onCreate.mock.calls.map(([input]) => input.requestId);
      expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[2]).not.toBe(ids[0]);
      expect(ids[3]).toBe(ids[2]);
    },
  );

  describe.each(["記録", "品目", "自動記録"])("%sの追加の失敗", (kind) => {
    const name = () =>
      screen.getByLabelText(kind === "品目" ? "品目名" : "品目");
    function open(onCreate: () => Promise<void>) {
      const common = { items, onCreate, onUpdate: vi.fn(), onDelete: vi.fn() };
      const filter = { filterKeywords: [], onClearFilter: vi.fn() };
      if (kind === "品目")
        return render(CalorieItemTable, { ...common, ...filter });
      if (kind === "自動記録")
        return render(CalorieAutoRecordPanel, { ...common, autoRecords });
      return render(CalorieRecordTable, {
        ...common,
        ...filter,
        records,
        windowOffset: 0,
        period,
        onWindowChange: vi.fn(),
      });
    }
    async function send() {
      await fireEvent.input(name(), { target: { value: "食品" } });
      if (kind === "品目")
        await fireEvent.input(screen.getByLabelText("kcal"), {
          target: { value: "200" },
        });
      if (kind === "自動記録")
        await fireEvent.input(screen.getByLabelText("時刻"), {
          target: { value: "07:30" },
        });
      await fireEvent.submit(name().closest("form")!);
      await waitFor(() => expect(name()).toHaveValue(""));
    }

    it.each(["応答の前に画面を移る", "次を書き始めてから画面を移る"])(
      "%s時も、失敗した内容を一覧に残し、送り直すと消す",
      async (scenario) => {
        const save = Promise.withResolvers<void>();
        const onCreate = vi
          .fn<() => Promise<void>>()
          .mockReturnValueOnce(save.promise)
          .mockResolvedValue();
        const view = open(onCreate);
        await send();
        if (scenario.startsWith("次"))
          await fireEvent.input(name(), { target: { value: "飲料" } });
        else view.unmount();
        save.reject(new Error("失敗"));
        await new Promise((resolve) => setTimeout(resolve, 0));
        view.unmount();

        const reopened = open(onCreate);
        expect(name()).toHaveValue("");
        expect(screen.queryAllByTestId("draft-restore")).toHaveLength(
          scenario.startsWith("次") ? 1 : 0,
        );
        expect(screen.getByTestId("calorie-unsaved")).toHaveTextContent("食品");
        await fireEvent.click(
          screen.getByRole("button", { name: /を再送信$/ }),
        );
        await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
        expect(onCreate.mock.calls[1]).toEqual(onCreate.mock.calls[0]);
        reopened.unmount();
        open(onCreate);
        expect(screen.queryByTestId("calorie-unsaved")).not.toBeInTheDocument();
      },
    );

    it("端末に保存できない時も、続けて失敗した内容を画面を移っても残し、送り直せる", async () => {
      const onCreate = vi.fn<() => Promise<void>>().mockResolvedValue();
      const failedCount = () =>
        screen.queryAllByRole("button", { name: /を再送信$/ }).length;
      const setItem = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw new Error("容量不足");
        });
      try {
        const view = open(onCreate);
        for (const count of [1, 2]) {
          const save = Promise.withResolvers<void>();
          onCreate.mockReturnValueOnce(save.promise);
          await send();
          await fireEvent.input(name(), { target: { value: "飲料" } });
          save.reject(new Error("失敗"));
          await waitFor(() => expect(failedCount()).toBe(count));
        }
        view.unmount();
        open(onCreate);
        for (const count of [1, 0]) {
          await fireEvent.click(
            screen.getAllByRole("button", { name: /を再送信$/ })[0],
          );
          await waitFor(() => expect(failedCount()).toBe(count));
        }
      } finally {
        setItem.mockRestore();
      }
    });
  });

  it("記録の追加・編集で品目に空白だけを入れて送ると理由を示して送信しない", async () => {
    const onCreate = vi.fn();
    const onUpdate = vi.fn();
    render(CalorieRecordTable, {
      items,
      records,
      windowOffset: 0,
      period,
      onWindowChange: vi.fn(),
      onCreate,
      onUpdate,
      onDelete: vi.fn(),
      filterKeywords: [],
      onClearFilter: vi.fn(),
    });
    const addInput = screen.getByLabelText("品目") as HTMLInputElement;
    expect(addInput).toHaveAttribute("pattern", ".*\\S.*");
    expect(addInput).toHaveAttribute(
      "title",
      "空白以外の文字を入力してください",
    );
    await fireEvent.input(addInput, { target: { value: "   " } });
    expect(addInput.validity.patternMismatch).toBe(true);
    expect(addInput.checkValidity()).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "記録を追加" }));
    expect(onCreate).not.toHaveBeenCalled();
    await fireEvent.submit(addInput.form!);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "空白以外の文字を入力してください",
    );
    expect(addInput).toHaveFocus();

    await editRow("記録の操作", 0);
    const editInput = screen.getByLabelText("品目") as HTMLInputElement;
    await fireEvent.input(editInput, { target: { value: "  \t " } });
    expect(editInput.validity.patternMismatch).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onUpdate).not.toHaveBeenCalled();
    await fireEvent.submit(editInput.form!);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "空白以外の文字を入力してください",
    );
    expect(editInput).toHaveFocus();
  });
});
