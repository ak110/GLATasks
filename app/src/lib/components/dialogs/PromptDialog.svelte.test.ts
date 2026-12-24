import { fireEvent, render, screen } from "@testing-library/svelte";
import type { ComponentProps } from "svelte";
import { describe, expect, it, vi } from "vitest";

import PromptDialog from "./PromptDialog.svelte";

describe("PromptDialog", () => {
  it("open=true のとき入力欄が表示される", () => {
    render(PromptDialog, {
      props: {
        open: true,
        inputLabel: "リスト名",
        submitLabel: "作成",
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("open=false のとき何も表示されない", () => {
    render(PromptDialog, {
      props: {
        open: false,
        inputLabel: "リスト名",
        submitLabel: "作成",
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("title が指定されたとき見出しが表示される", () => {
    render(PromptDialog, {
      props: {
        open: true,
        title: "リスト名を入力",
        inputLabel: "リスト名",
        submitLabel: "作成",
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(
      screen.getByRole("heading", { name: "リスト名を入力" }),
    ).toBeInTheDocument();
  });

  it("入力欄は画面上のラベルを名前に持つ", () => {
    render(PromptDialog, {
      props: {
        open: true,
        inputLabel: "リスト名",
        submitLabel: "作成",
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.getByRole("textbox", { name: "リスト名" })).toBeVisible();
  });

  it("submitLabel と cancelLabel が表示される", () => {
    render(PromptDialog, {
      props: {
        open: true,
        submitLabel: "作成",
        cancelLabel: "やめる",
        inputLabel: "リスト名",
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
      },
    });

    expect(screen.getByRole("button", { name: "作成" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "やめる" })).toBeInTheDocument();
  });

  it("空のまま確定すると、理由を欄の下に出して欄へフォーカスを移す", async () => {
    const onSubmit = vi.fn();
    render(PromptDialog, {
      props: {
        open: true,
        inputLabel: "リスト名",
        submitLabel: "保存",
        onSubmit,
        onCancel: vi.fn(),
      },
    });
    const input = screen.getByRole("textbox", { name: "リスト名" });
    await fireEvent.input(input, { target: { value: "  " } });
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveAccessibleDescription("リスト名を入力してください。");
    expect(input).toHaveFocus();
  });

  it("確定の操作名を省くと型検査で失敗する", () => {
    // @ts-expect-error submitLabelは必須で、汎用の語の既定値を持たない
    const props: ComponentProps<typeof PromptDialog> = {
      open: true,
      inputLabel: "リスト名",
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
    };
    expect(props).not.toHaveProperty("submitLabel");
  });

  it("応答を待つ間は二重に送らず、失敗しても入力を残す", async () => {
    const save = Promise.withResolvers<void>();
    const onSubmit = vi.fn(() => save.promise);
    render(PromptDialog, {
      props: {
        open: true,
        inputLabel: "リスト名",
        submitLabel: "保存",
        onSubmit,
        onCancel: vi.fn(),
      },
    });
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
