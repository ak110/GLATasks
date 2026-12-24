let topDialog: HTMLElement | undefined;
const layers = new Set<() => void>();

// pyfltr: allow-comment — 開いたダイアログの外は、手前に描いても操作と読み上げの対象から外れる。通知を一番上のダイアログの中へ移す。
export function setTopDialog(dialog: HTMLElement | undefined): void {
  topDialog = dialog;
  for (const place of layers) place();
}

export function notificationLayer(node: HTMLElement) {
  const home = document.createComment("");
  node.before(home);
  let focusOrigin =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined;

  function place() {
    if (node.matches(":popover-open")) node.hidePopover();
    if (topDialog) topDialog.append(node);
    else home.after(node);
    if (node.isConnected) node.showPopover();
  }
  function rememberFocus({ target }: FocusEvent) {
    if (target instanceof HTMLElement && !node.contains(target))
      focusOrigin = target;
  }
  // pyfltr: allow-comment — 閉じるボタンは通知と一緒に消えるため、ダイアログの中の、押す前にいた場所へフォーカスを戻す。
  // pyfltr: allow-comment — 閉じる処理は、この後に文書全体の側で受け取る。その処理と画面の更新が済むのを待つ。
  async function restoreFocus() {
    await new Promise((resolve) => setTimeout(resolve));
    if (!topDialog || document.activeElement !== document.body) return;
    const target = topDialog.contains(focusOrigin ?? null)
      ? focusOrigin
      : topDialog.querySelector<HTMLElement>("button");
    target?.focus({ preventScroll: true });
  }

  place();
  layers.add(place);
  document.addEventListener("focusin", rememberFocus);
  node.addEventListener("click", restoreFocus);
  return () => {
    layers.delete(place);
    document.removeEventListener("focusin", rememberFocus);
    home.remove();
    if (node.matches(":popover-open")) node.hidePopover();
  };
}
