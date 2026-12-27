export function keepFocusVisible(container: HTMLElement) {
  function reveal() {
    const focused = document.activeElement;
    if (focused && container.contains(focused))
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  window.addEventListener("resize", reveal);
  return () => window.removeEventListener("resize", reveal);
}
