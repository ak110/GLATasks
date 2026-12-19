export function clampDetector(
  node: HTMLElement,
  onClamp: (isClamped: boolean) => void,
): { destroy: () => void } {
  const check = () => {
    const isClamped = node.scrollHeight > node.clientHeight;
    onClamp(isClamped);
  };
  check();
  let frame: number | undefined;
  const observer = new ResizeObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      check();
    });
  });
  observer.observe(node);
  return {
    destroy() {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
