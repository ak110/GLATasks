import { render, screen } from "@testing-library/svelte";
import type { ComponentProps } from "svelte";
import { describe, expect, it, vi } from "vitest";
import ConfirmDialog from "./ConfirmDialog.svelte";

type Props = ComponentProps<typeof ConfirmDialog>;

function createBaseProps(): Omit<Props, "confirmLabel"> {
  return {
    open: true,
    title: "項目の削除",
    message: "本当に削除しますか？",
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  };
}

function renderDialog(overrides: Partial<Props> = {}) {
  render(ConfirmDialog, {
    props: { ...createBaseProps(), confirmLabel: "削除", ...overrides },
  });
}

describe("ConfirmDialog", () => {
  it("open=true のときメッセージが表示される", () => {
    renderDialog();

    expect(screen.getByText("本当に削除しますか？")).toBeInTheDocument();
  });

  it("open=false のとき何も表示されない", () => {
    renderDialog({ open: false });

    expect(screen.queryByText("本当に削除しますか？")).not.toBeInTheDocument();
  });

  it("title が指定されたとき見出しが表示される", () => {
    renderDialog({ title: "削除の確認" });

    expect(
      screen.getByRole("heading", { name: "削除の確認" }),
    ).toBeInTheDocument();
  });

  it("confirmLabel と cancelLabel が表示される", () => {
    renderDialog({ confirmLabel: "はい", cancelLabel: "いいえ" });

    expect(screen.getByRole("button", { name: "はい" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "いいえ" })).toBeInTheDocument();
  });

  it("確定の操作名を省くと型検査で失敗する", () => {
    // @ts-expect-error confirmLabelは必須で、汎用の語の既定値を持たない
    const props: Props = createBaseProps();
    expect(props).not.toHaveProperty("confirmLabel");
  });
});
