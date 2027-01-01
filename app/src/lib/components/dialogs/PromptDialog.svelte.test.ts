import { fireEvent, render, screen } from "@testing-library/svelte";
import type { ComponentProps } from "svelte";
import { describe, expect, it, vi } from "vitest";

import PromptDialog from "./PromptDialog.svelte";

type Props = ComponentProps<typeof PromptDialog>;

function createBaseProps(): Omit<Props, "submitLabel"> {
  return {
    open: true,
    inputLabel: "リスト名",
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
  };
}

function renderDialog(overrides: Partial<Props> = {}) {
  render(PromptDialog, {
    props: { ...createBaseProps(), submitLabel: "作成", ...overrides },
  });
}

describe("PromptDialog", () => {
  it("open=true のとき入力欄が表示される", () => {
    renderDialog();

    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("open=false のとき何も表示されない", () => {
    renderDialog({ open: false });

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("title が指定されたとき見出しが表示される", () => {
    renderDialog({ title: "リスト名を入力" });

    expect(
      screen.getByRole("heading", { name: "リスト名を入力" }),
    ).toBeInTheDocument();
  });

  it("入力欄は画面上のラベルを名前に持つ", () => {
    renderDialog();

    expect(screen.getByRole("textbox", { name: "リスト名" })).toBeVisible();
  });

  it("submitLabel と cancelLabel が表示される", () => {
    renderDialog({ cancelLabel: "やめる" });

    expect(screen.getByRole("button", { name: "作成" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "やめる" })).toBeInTheDocument();
  });

  it("空のまま確定すると、理由を欄の下に出して欄へフォーカスを移す", async () => {
    const onSubmit = vi.fn();
    renderDialog({ submitLabel: "保存", onSubmit });
    const input = screen.getByRole("textbox", { name: "リスト名" });
    await fireEvent.input(input, { target: { value: "  " } });
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveAccessibleDescription("リスト名を入力してください。");
    expect(input).toHaveFocus();
  });

  it("確定の操作名を省くと型検査で失敗する", () => {
    // @ts-expect-error submitLabelは必須で、汎用の語の既定値を持たない
    const props: Props = createBaseProps();
    expect(props).not.toHaveProperty("submitLabel");
  });

  it("応答を待つ間は二重に送らず、失敗しても入力を残す", async () => {
    const save = Promise.withResolvers<void>();
    const onSubmit = vi.fn(() => save.promise);
    renderDialog({ submitLabel: "保存", onSubmit });
    const field = screen.getByRole("textbox");
    await fireEvent.input(field, { target: { value: "新しい名前" } });
    const button = screen.getByRole("button", { name: "保存" });
    await fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    await fireEvent.submit(field.closest("form")!);
    expect(onSubmit).toHaveBeenCalledOnce();
    save.resolve();
    await vi.waitFor(() => expect(button).toBeEnabled());
    expect(field).toHaveValue("新しい名前");
  });
});
