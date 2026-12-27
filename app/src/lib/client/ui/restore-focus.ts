import { tick } from "svelte";

export function focusIfLost(
  ...candidates: (() => HTMLElement | null | undefined)[]
): boolean {
  for (const getTarget of candidates) {
    if (document.activeElement !== document.body) return true;
    getTarget()?.focus();
  }
  return document.activeElement !== document.body;
}

export async function restoreFocusAfterTick(
  ...candidates: (() => HTMLElement | null | undefined)[]
): Promise<boolean> {
  await tick();
  return focusIfLost(...candidates);
}
