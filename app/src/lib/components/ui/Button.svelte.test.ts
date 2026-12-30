import { fireEvent, render, screen } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";
import Button from "./Button.svelte";
import IconButton from "./IconButton.svelte";
import CancelButton from "../dialogs/CancelButton.svelte";

it.each(["Button", "IconButton", "CancelButton"])(
  "%sは処理中もフォーカスを保ち、再押下と既定の動作を止める",
  async (kind) => {
    const onclick = vi.fn();
    const view =
      kind === "Button"
        ? render(Button, { variant: "primary", type: "submit", onclick })
        : kind === "IconButton"
          ? render(IconButton, { "aria-label": "追加", onclick })
          : render(CancelButton, { onclick });
    const button = screen.getByRole("button");
    button.focus();
    await fireEvent.click(button);
    await view.rerender({ busy: true });
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("disabled");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(await fireEvent.click(button)).toBe(false);
    expect(onclick).toHaveBeenCalledOnce();
    await view.rerender({ busy: false });
    await fireEvent.click(button);
    expect(onclick).toHaveBeenCalledTimes(2);
  },
);
