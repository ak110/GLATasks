import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import CalorieBulkControls from "./CalorieBulkControls.svelte";

async function submit(kind: "create" | "delete") {
  const form = screen.getByTestId(`calorie-bulk-${kind}-form`);
  for (const label of ["開始日", "終了日"]) {
    await fireEvent.input(within(form).getByLabelText(label), {
      target: { value: "2026-08-01" },
    });
  }
  await fireEvent.input(within(form).getByLabelText("品目"), {
    target: { value: "食品" },
  });
  if (kind === "create") {
    await fireEvent.input(within(form).getByLabelText("時刻"), {
      target: { value: "08:00" },
    });
  }
  await fireEvent.submit(form);
}

async function confirmDelete() {
  await fireEvent.click(
    within(screen.getByRole("dialog", { name: "記録の一括削除" })).getByRole(
      "button",
      { name: /^削除$/ },
    ),
  );
}

async function expectResult(message: string) {
  await waitFor(() =>
    expect(screen.getByTestId("calorie-bulk-status").textContent?.trim()).toBe(
      message,
    ),
  );
}

describe("一括操作の最後に完了した結果", () => {
  it.each([
    ["create", new Error("通信失敗")],
    ["delete", new Error("対象の業務エラー")],
    ["create", "追加失敗"],
    ["delete", "削除失敗"],
  ] as const)(
    "%sの失敗で原因と反映確認を案内する: %s",
    async (kind, failure) => {
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: vi.fn().mockRejectedValue(failure),
        onBulkDelete: vi.fn().mockRejectedValue(failure),
      });
      await submit(kind);
      if (kind === "delete") await confirmDelete();
      await expectResult(
        `${failure instanceof Error ? failure.message : failure}。反映されたか記録の一覧を確認してから、再操作してください`,
      );
    },
  );
  it.each(["create", "delete"] as const)(
    "%sの後に反対の操作を完了すると結果を置換する",
    async (first) => {
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: vi.fn().mockResolvedValue({ added: 3 }),
        onBulkDelete: vi.fn().mockResolvedValue({ deleted: 2 }),
      });
      for (const kind of [
        first,
        first === "create" ? "delete" : "create",
      ] as const) {
        await submit(kind);
        if (kind === "delete") await confirmDelete();
        await expectResult(
          kind === "create"
            ? "3件の記録を追加しました"
            : "2件の記録を削除しました",
        );
      }
    },
  );

  it.each(["create", "delete"] as const)(
    "並行送信で%sが後に完了するとその結果だけを表示する",
    async (last) => {
      const create = Promise.withResolvers<{ added: number }>();
      const remove = Promise.withResolvers<{ deleted: number }>();
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: () => create.promise,
        onBulkDelete: () => remove.promise,
      });
      await submit("create");
      await submit("delete");
      await confirmDelete();
      if (last === "create") {
        remove.resolve({ deleted: 2 });
        await expectResult("2件の記録を削除しました");
        expect(
          screen.getByRole("button", { name: "一括追加" }),
        ).toHaveAttribute("aria-disabled", "true");
        expect(screen.getByText("一括追加中")).toBeInTheDocument();
        create.resolve({ added: 3 });
        await expectResult("3件の記録を追加しました");
      } else {
        create.resolve({ added: 3 });
        await expectResult("3件の記録を追加しました");
        expect(
          screen.getByRole("button", { name: "一括削除" }),
        ).toHaveAttribute("aria-disabled", "true");
        remove.resolve({ deleted: 2 });
        await expectResult("2件の記録を削除しました");
      }
    },
  );

  it("追加失敗でも削除の確認を保持し、削除完了時に失敗表示を置換する", async () => {
    const create = Promise.withResolvers<{ added: number }>();
    render(CalorieBulkControls, {
      items: [{ id: 1, name: "食品" }],
      onBulkCreate: () => create.promise,
      onBulkDelete: vi.fn().mockResolvedValue({ deleted: 2 }),
    });
    await submit("create");
    await submit("delete");
    create.reject(new Error("追加失敗"));
    await expectResult(
      "追加失敗。反映されたか記録の一覧を確認してから、再操作してください",
    );
    expect(
      screen.getByRole("dialog", { name: "記録の一括削除" }),
    ).toBeVisible();
    await confirmDelete();
    await expectResult("2件の記録を削除しました");
  });
});

describe("送信後も欄に残る条件の、未保存の入力が無いとみなす値", () => {
  it.each(["create", "delete"] as const)(
    "%sの再送をブラウザーが止めた時は前の成功件数を消す",
    async (kind) => {
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: vi.fn().mockResolvedValue({ added: 1 }),
        onBulkDelete: vi.fn().mockResolvedValue({ deleted: 1 }),
      });
      await submit(kind);
      if (kind === "delete") await confirmDelete();
      const form = within(screen.getByTestId(`calorie-bulk-${kind}-form`));
      expect(await form.findByRole("status")).toBeVisible();
      const field = form.getByLabelText("開始日");
      await fireEvent.input(field, { target: { value: "" } });
      await fireEvent.invalid(field);
      expect(form.queryByRole("status")).not.toBeInTheDocument();
      expect(field).toHaveAttribute("data-clean-value", "2026-08-01");
    },
  );

  function cleanValues(kind: "create" | "delete") {
    const form = screen.getByTestId(`calorie-bulk-${kind}-form`);
    return ["開始日", "終了日", "品目"].map((label) => {
      const field = within(form).getByLabelText(label);
      if (!(field instanceof HTMLInputElement)) throw new Error(label);
      return [field.value, field.dataset.cleanValue];
    });
  }

  it.each(["create", "delete"] as const)(
    "%sに成功すると欄の値を未保存の入力が無いとみなす値にする",
    async (kind) => {
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: vi.fn().mockResolvedValue({ added: 3 }),
        onBulkDelete: vi.fn().mockResolvedValue({ deleted: 2 }),
      });
      await submit(kind);
      if (kind === "delete") await confirmDelete();
      await waitFor(() =>
        expect(cleanValues(kind)).toEqual([
          ["2026-08-01", "2026-08-01"],
          ["2026-08-01", "2026-08-01"],
          ["食品", "食品"],
        ]),
      );
      const form = screen.getByTestId(`calorie-bulk-${kind}-form`);
      expect(within(form).getByRole("status")).toBeVisible();
      await fireEvent.input(within(form).getByLabelText("品目"), {
        target: { value: "書きかけ" },
      });
      await fireEvent.submit(form);
      expect(within(form).getByRole("alert")).toBeVisible();
      expect(within(form).queryByRole("status")).not.toBeInTheDocument();
      expect(cleanValues(kind)[2]).toEqual(["書きかけ", "食品"]);
    },
  );

  it.each(["create", "delete"] as const)(
    "%sに失敗すると欄の値を未保存のまま残す",
    async (kind) => {
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: vi.fn().mockRejectedValue(new Error("通信失敗")),
        onBulkDelete: vi.fn().mockRejectedValue(new Error("通信失敗")),
      });
      await submit(kind);
      if (kind === "delete") await confirmDelete();
      await expectResult(
        "通信失敗。反映されたか記録の一覧を確認してから、再操作してください",
      );
      expect(cleanValues(kind)).toEqual([
        ["2026-08-01", ""],
        ["2026-08-01", ""],
        ["食品", ""],
      ]);
    },
  );
});

describe("品目表にない品目名の送信", () => {
  it.each(["create", "delete"] as const)(
    "%sは理由を示して品目欄へ戻し、直すと送信できる",
    async (kind) => {
      const onBulkCreate = vi.fn().mockResolvedValue({ added: 1 });
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "別の食品" }],
        onBulkCreate,
        onBulkDelete: vi.fn(),
      });
      const other = within(
        screen.getByTestId(
          kind === "create"
            ? "calorie-bulk-delete-form"
            : "calorie-bulk-create-form",
        ),
      );
      const draft = {
        開始日: "2026-09-01",
        終了日: "2026-09-03",
        品目: "別の食品",
      };
      for (const [label, value] of Object.entries(draft)) {
        await fireEvent.input(other.getByLabelText(label), {
          target: { value },
        });
      }
      await submit(kind);
      for (const [label, value] of Object.entries(draft)) {
        expect(other.getByLabelText(label)).toHaveValue(value);
      }
      expect(other.queryByRole("alert")).not.toBeInTheDocument();
      const form = screen.getByTestId(`calorie-bulk-${kind}-form`);
      const field = within(form).getByLabelText("品目");
      expect(within(form).getByRole("alert")).toHaveTextContent(
        "品目表にある品目を選んでください。",
      );
      expect(field).toHaveFocus();
      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(
        "品目表にある品目を選んでください。",
      );
      expect(onBulkCreate).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      await fireEvent.input(field, { target: { value: "別の食品" } });
      expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
      await fireEvent.submit(form);
      if (kind === "create") expect(onBulkCreate).toHaveBeenCalledOnce();
      else expect(screen.getByRole("dialog")).toBeVisible();
    },
  );
});

describe("一括操作の失敗の原因", () => {
  it.each(["create", "delete"] as const)(
    "%sの通信失敗と入力の検証エラーを日本語で示す",
    async (kind) => {
      const invalid = Object.assign(new Error('[{"code":"custom"}]'), {
        data: {
          validationIssues: [{ message: "終了日は開始日以降にしてください。" }],
        },
      });
      const send = vi
        .fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockRejectedValueOnce(invalid);
      render(CalorieBulkControls, {
        items: [{ id: 1, name: "食品" }],
        onBulkCreate: send,
        onBulkDelete: send,
      });
      for (const cause of [
        "通信に失敗しました",
        "終了日は開始日以降にしてください",
      ]) {
        await submit(kind);
        if (kind === "delete") await confirmDelete();
        await expectResult(
          `${cause}。反映されたか記録の一覧を確認してから、再操作してください`,
        );
      }
    },
  );
});
