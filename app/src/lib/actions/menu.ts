import { tick } from "svelte";

type MenuState = { open: boolean; onClose: () => void };

export function menuBehavior(node: HTMLElement, initial: MenuState) {
  let state = initial;
  let shown = false;
  function update(next: MenuState) {
    const opening = next.open && !shown;
    shown = next.open;
    state = next;
    const trigger = node.querySelector("button");
    trigger?.setAttribute("aria-haspopup", "menu");
    trigger?.setAttribute("aria-expanded", String(state.open));
    void tick().then(() => {
      const menu = node.querySelector<HTMLElement>("[data-menu-frame]");
      menu?.setAttribute("role", "menu");
      for (const button of menu?.querySelectorAll("button, a[href]") ?? [])
        button.setAttribute("role", "menuitem");
      if (opening) menu?.scrollIntoView({ block: "nearest" });
    });
  }
  function outside(event: MouseEvent) {
    if (
      state.open &&
      event.target instanceof Node &&
      !node.contains(event.target)
    )
      state.onClose();
  }
  function escape(event: KeyboardEvent) {
    if (!state.open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    state.onClose();
    node.querySelector("button")?.focus();
  }
  function keyboard(event: KeyboardEvent) {
    if (
      !state.open ||
      !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
    )
      return;
    const items = [
      ...node.querySelectorAll<HTMLElement>(
        "[data-menu-frame] button:not(:disabled), [data-menu-frame] a[href]",
      ),
    ];
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) %
            items.length;
    event.preventDefault();
    items[next].focus();
  }
  // pyfltr: allow-comment — 項目から開いたダイアログが、閉じた後に戻るフォーカスの起点をここにする。
  function restoreFocus(event: MouseEvent) {
    if (
      event.target instanceof Element &&
      event.target.closest("[data-menu-frame]")
    )
      node.querySelector("button")?.focus({ preventScroll: true });
  }
  update(initial);
  document.addEventListener("mousedown", outside);
  document.addEventListener("keydown", escape);
  node.addEventListener("keydown", keyboard);
  node.addEventListener("click", restoreFocus, true);
  return {
    update,
    destroy() {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
      node.removeEventListener("keydown", keyboard);
      node.removeEventListener("click", restoreFocus, true);
    },
  };
}
