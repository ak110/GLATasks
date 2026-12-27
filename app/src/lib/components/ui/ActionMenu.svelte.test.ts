import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import Fixture from "./ActionMenu.test-fixture.svelte";

describe("ActionMenu", () => {
  it("ARIAを同期し、矢印・Home・Endでリンクとコマンドを移動でき、外側クリックとEscで閉じる", async () => {
    render(Fixture, { onEdit: vi.fn() });
    const trigger = screen.getByTestId("menu-trigger");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const link = screen.getByRole("menuitem", { name: "設定" });
    const edit = screen.getByRole("menuitem", { name: "編集" });
    const logout = screen.getByRole("menuitem", { name: "ログアウト" });

    trigger.focus();
    await fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(link).toHaveFocus();
    await fireEvent.keyDown(link, { key: "ArrowDown" });
    expect(edit).toHaveFocus();
    await fireEvent.keyDown(edit, { key: "End" });
    expect(logout).toHaveFocus();
    await fireEvent.keyDown(logout, { key: "Home" });
    expect(link).toHaveFocus();

    await fireEvent.keyDown(link, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();

    await fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    trigger.focus();
    await fireEvent.keyDown(trigger, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();

    await fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await fireEvent.mouseDown(document.body);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("項目を押すと、項目の処理より先にメニューを開いたボタンへフォーカスを戻して閉じる", async () => {
    let focusedDuringClick: Element | null = null;
    render(Fixture, {
      onEdit: () => {
        focusedDuringClick = document.activeElement;
      },
    });
    const trigger = screen.getByTestId("menu-trigger");
    await fireEvent.click(trigger);
    const edit = screen.getByRole("menuitem", { name: "編集" });
    edit.focus();
    await fireEvent.click(edit);
    expect(focusedDuringClick).toBe(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("submitボタンは押下直後にDOMから外さずフォーム送信を妨げない", async () => {
    render(Fixture, { onEdit: vi.fn() });
    const trigger = screen.getByTestId("menu-trigger");
    await fireEvent.click(trigger);
    const logout = screen.getByRole("menuitem", { name: "ログアウト" });
    await fireEvent.click(logout);
    expect(logout).toBeInTheDocument();
  });
});
