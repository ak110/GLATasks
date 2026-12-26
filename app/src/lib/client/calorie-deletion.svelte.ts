import { tick } from "svelte";

export function createCalorieDeletion<Row extends { id: number }>(
  remove: (id: Row["id"]) => unknown,
  addArea: () => HTMLElement | undefined,
) {
  let target = $state<Row>();
  let pending = $state(false);

  return {
    get target() {
      return target;
    },
    get pending() {
      return pending;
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
      pending = true;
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
        pending = false;
      }
    },
  };
}
