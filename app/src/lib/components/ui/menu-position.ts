export interface Rect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

const VIEWPORT_MARGIN_PX = 8;

export function computeFallbackMenuPosition(
  trigger: Rect,
  menu: Pick<Rect, "width" | "height">,
  viewport: Viewport,
): { left: number; top: number } {
  const maxTop = Math.max(
    VIEWPORT_MARGIN_PX,
    viewport.height - menu.height - VIEWPORT_MARGIN_PX,
  );
  let top = trigger.bottom;
  if (top + menu.height > viewport.height - VIEWPORT_MARGIN_PX) {
    const above = trigger.top - menu.height;
    top = above >= VIEWPORT_MARGIN_PX ? above : maxTop;
  }

  const maxLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    viewport.width - menu.width - VIEWPORT_MARGIN_PX,
  );
  const preferredLeft = trigger.right - menu.width;
  const left = Math.min(Math.max(preferredLeft, VIEWPORT_MARGIN_PX), maxLeft);
  return { left, top };
}
