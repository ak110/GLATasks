import { afterEach, describe, expect, it } from "vitest";
import { focusIfLost, restoreFocusAfterTick } from "./restore-focus.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("削除後のフォーカス復帰", () => {
  it("フォーカスがbodyに落ちた時だけ先頭の候補から順に移す", () => {
    const first = document.createElement("button");
    const second = document.createElement("button");
    document.body.append(first, second);
    document.body.focus();

    expect(
      focusIfLost(
        () => undefined,
        () => first,
        () => second,
      ),
    ).toBe(true);
    expect(first).toHaveFocus();
  });

  it("すでに別の要素へフォーカスがある時は動かさない", async () => {
    const existing = document.createElement("button");
    const fallback = document.createElement("button");
    document.body.append(existing, fallback);
    existing.focus();

    expect(await restoreFocusAfterTick(() => fallback)).toBe(true);
    expect(existing).toHaveFocus();
  });

  it("最初の候補がフォーカスを受けられない場合は次の候補へ移す", async () => {
    const disabled = document.createElement("button");
    disabled.disabled = true;
    const fallback = document.createElement("button");
    document.body.append(disabled, fallback);
    document.body.focus();

    expect(
      await restoreFocusAfterTick(
        () => disabled,
        () => fallback,
      ),
    ).toBe(true);
    expect(fallback).toHaveFocus();
  });
});
