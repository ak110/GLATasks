export function keepFocusVisible(container: HTMLElement) {
  function reveal() {
    const focused = document.activeElement;
    if (focused && container.contains(focused))
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  window.addEventListener("resize", reveal);
  return () => window.removeEventListener("resize", reveal);
}

// pyfltr: allow-comment — ブラウザーは、日付欄では中の年月日、複数行の入力欄では文字の位置までしか動かさず、欄の端とフォーカスの輪が隠れる。
export function revealFocusOnTab(container: HTMLElement) {
  function reveal() {
    const focused = document.activeElement;
    if (!focused || !container.contains(focused)) return;
    const target = focused.closest("label") ?? focused;
    if (target.clientHeight < container.clientHeight)
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Tab") requestAnimationFrame(reveal);
  }
  window.addEventListener("keydown", handleKeydown);
  return () => window.removeEventListener("keydown", handleKeydown);
}
