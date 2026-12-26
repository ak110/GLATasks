import { tick } from "svelte";

export function createCalorieDeletion<Row extends { id: number }>(
  remove: (id: Row["id"]) => unknown,
  addArea: () => HTMLElement | undefined,
) {
  let target = $state<Row>();
  let pending = $state.raw<Row>();

  return {
    get target() {
      return target;
    },
    get confirmDisabled() {
      return pending !== undefined && pending !== target;
    },
    get busyLabel() {
      return pending && pending === target ? "削除中" : undefined;
    },
    open(row: Row) {
      target = { ...row };
    },
    cancel() {
      target = undefined;
    },
    async confirm() {
      if (!target || pending) return;
      const selected = target;
      pending = selected;
      try {
        await remove(selected.id);
        if (target === selected) target = undefined;
        await tick();
        if (!target && document.activeElement === document.body) {
          addArea()
            ?.querySelector<HTMLButtonElement>('button[type="submit"]')
            ?.focus();
        }
      } finally {
        pending = undefined;
      }
    },
  };
}
