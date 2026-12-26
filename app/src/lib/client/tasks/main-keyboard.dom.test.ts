import { afterEach, beforeEach, expect, it } from "vitest";
import { handleMainKeyboard } from "./main-keyboard.svelte.ts";

beforeEach(() => {
  document.body.innerHTML = `
    <form data-testid="task-add-form"><textarea></textarea></form>
    <input data-testid="search-input" />`;
  document.addEventListener("keydown", handleMainKeyboard);
});
afterEach(() => {
  document.removeEventListener("keydown", handleMainKeyboard);
  document.body.innerHTML = "";
});

function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  document.body.dispatchEvent(event);
  return event;
}

it.each([
  ["n", "textarea"],
  ["/", "[data-testid='search-input']"],
])("%sだけを押すと欄へフォーカスを移す", (key, selector) => {
  expect(press({ key }).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(document.querySelector(selector));
});

it.each([
  { key: "n", ctrlKey: true },
  { key: "n", metaKey: true },
  { key: "n", altKey: true },
  { key: "/", ctrlKey: true },
  { key: "n", isComposing: true },
])("%jはブラウザーの既定の動作に任せる", (init) => {
  expect(press(init).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(document.body);
});
