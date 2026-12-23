import { getContext, setContext } from "svelte";

const KEY = Symbol("dialog-close");

export function provideDialogClose(close: () => void): void {
  setContext(KEY, close);
}

export function useDialogClose(): () => void {
  return getContext<() => void>(KEY);
}
