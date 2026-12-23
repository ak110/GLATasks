import { getContext, setContext } from "svelte";

const KEY = Symbol("dialog-close");

export function provideDialogClose(close: () => void): void {
  setContext(KEY, close);
}

export function useDialogClose(): (() => void) | undefined {
  return getContext<(() => void) | undefined>(KEY);
}
