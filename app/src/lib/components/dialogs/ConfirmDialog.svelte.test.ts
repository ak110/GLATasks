import { render, screen } from "@testing-library/svelte";
import type { ComponentProps } from "svelte";
import { describe, expect, it, vi } from "vitest";
import ConfirmDialog from "./ConfirmDialog.svelte";

describe("ConfirmDialog", () => {
  it("open=true のときメッセージが表示される", () => {
    render(ConfirmDialog, {
      props: {
        open: true,
        title: "項目の削除",
        message: "本当に削除しますか？",
        confirmLabel: "削除",
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.getByText("本当に削除しますか？")).toBeInTheDocument();
  });

  it("open=false のとき何も表示されない", () => {
    render(ConfirmDialog, {
      props: {
        open: false,
        title: "項目の削除",
        message: "本当に削除しますか？",
        confirmLabel: "削除",
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.queryByText("本当に削除しますか？")).not.toBeInTheDocument();
  });

  it("title が指定されたとき見出しが表示される", () => {
    render(ConfirmDialog, {
      props: {
        open: true,
        title: "削除の確認",
        message: "この操作は取り消せません。",
        confirmLabel: "削除",
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(
      screen.getByRole("heading", { name: "削除の確認" }),
    ).toBeInTheDocument();
  });

  it("confirmLabel と cancelLabel が表示される", () => {
    render(ConfirmDialog, {
      props: {
        open: true,
        title: "項目の削除",
        message: "確認してください。",
        confirmLabel: "はい",
        cancelLabel: "いいえ",
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.getByRole("button", { name: "はい" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "いいえ" })).toBeInTheDocument();
  });

  it("確定の操作名を省くと型検査で失敗する", () => {
    // @ts-expect-error confirmLabelは必須で、汎用の語の既定値を持たない
    const props: ComponentProps<typeof ConfirmDialog> = {
      open: true,
      title: "項目の削除",
      message: "確認してください。",
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    };
    expect(props).not.toHaveProperty("confirmLabel");
  });
});
