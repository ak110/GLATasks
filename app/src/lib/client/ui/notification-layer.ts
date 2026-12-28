let topDialog: HTMLElement | undefined;
const layers = new Set<() => void>();

// pyfltr: allow-comment — 開いたダイアログの外は、手前に描いても操作と読み上げの対象から外れる。通知を一番上のダイアログの中へ移す。
export function setTopDialog(dialog: HTMLElement | undefined): void {
  topDialog = dialog;
  for (const place of layers) place();
}

export function notificationLayer(node: HTMLElement) {
  return attachLayer(node, false);
}

// pyfltr: allow-comment — 失敗の通知は、押し直すボタンに重ならないよう、ダイアログの見出しと本文の間に入れる。
export function dialogNoticeLayer(node: HTMLElement) {
  return attachLayer(node, true);
}

// pyfltr: allow-comment — 通知の分だけ上へ広げるか本文を縮め、本文の見えている位置を保つ。押したボタンが動くと、続けて押し直せない。
function insertAboveBody(node: HTMLElement, body: HTMLElement) {
  const dialog = body.parentElement!;
  const bottom = Math.max(
    0,
    window.innerHeight - dialog.getBoundingClientRect().bottom,
  );
  let height = body.clientHeight;
  let top = body.scrollTop;

  function keepPosition() {
    const next = body.clientHeight;
    if (next === height) return;
    body.scrollTop = top + height - next;
    height = next;
    top = body.scrollTop;
  }
  function rememberScroll() {
    if (body.clientHeight === height) top = body.scrollTop;
  }
  function unpin() {
    dialog.style.marginBottom = "";
    dialog.style.maxHeight = "";
  }

  dialog.style.marginBottom = `${bottom}px`;
  dialog.style.maxHeight = `calc(100dvh - 1rem - ${bottom}px)`;
  node.removeAttribute("popover");
  node.dataset.inDialog = "";
  body.before(node);
  keepPosition();
  const observer = new ResizeObserver(keepPosition);
  observer.observe(node);
  body.addEventListener("scroll", rememberScroll);
  window.addEventListener("resize", unpin);
  return () => {
    observer.disconnect();
    body.removeEventListener("scroll", rememberScroll);
    window.removeEventListener("resize", unpin);
    node.remove();
    unpin();
    keepPosition();
    delete node.dataset.inDialog;
    node.setAttribute("popover", "manual");
  };
}

function attachLayer(node: HTMLElement, floating: boolean) {
  let takeOut: (() => void) | undefined;
  const home = document.createComment("");
  node.before(home);
  let focusOrigin =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined;

  function place() {
    takeOut?.();
    takeOut = undefined;
    if (node.matches(":popover-open")) node.hidePopover();
    const body = topDialog?.querySelector<HTMLElement>(
      ":scope > [data-dialog-body]",
    );
    if (body && floating) {
      takeOut = insertAboveBody(node, body);
      return;
    }
    if (body || (!topDialog && !floating)) {
      node.removeAttribute("popover");
      if (body) body.before(node);
      else home.after(node);
      return;
    }
    if (topDialog) topDialog.append(node);
    else home.after(node);
    node.setAttribute("popover", "manual");
    if (node.isConnected) node.showPopover();
  }
  function rememberFocus({ target }: FocusEvent) {
    if (target instanceof HTMLElement && !node.contains(target))
      focusOrigin = target;
  }
  // pyfltr: allow-comment — 閉じるボタンは通知と一緒に消えるため、押す前にいた場所へフォーカスを戻す。
  // pyfltr: allow-comment — 閉じる処理は、この後に文書全体の側で受け取る。その処理と画面の更新が済むのを待つ。
  async function restoreFocus() {
    await new Promise((resolve) => setTimeout(resolve));
    if (document.activeElement !== document.body) return;
    const target = (topDialog ?? document.body).contains(focusOrigin ?? null)
      ? focusOrigin
      : topDialog?.querySelector<HTMLElement>("button");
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
    takeOut?.();
    if (node.matches(":popover-open")) node.hidePopover();
  };
}
