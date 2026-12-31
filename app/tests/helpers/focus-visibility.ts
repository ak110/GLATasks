import { expect, type Page } from "@playwright/test";

const MAX_STOPS = 150;

// pyfltr: allow-comment — 測る前に部品をスクロールして表示すると、キー操作で隠れる不具合を見つけられない。TabとShift+Tabだけで移る。
export async function expectTabStopsVisible(
  page: Page,
  screen: string,
): Promise<void> {
  for (const key of ["Tab", "Shift+Tab"]) {
    const hidden: string[] = [];
    const visited = new Set<string>();
    for (let count = 0; count < MAX_STOPS; count++) {
      await page.keyboard.press(key);
      const stop = await measureFocused(page);
      if (stop === undefined) {
        if (visited.size > 0) break;
        continue;
      }
      visited.add(stop.name);
      if (stop.cut > 0.6) hidden.push(`${stop.name} ${stop.cut}px`);
    }
    expect(visited.size, `${screen} ${key}`).toBeGreaterThan(5);
    expect.soft(hidden, `${screen} ${key}で移った部品が隠れる`).toEqual([]);
  }
}

function measureFocused(page: Page) {
  return page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const focused = document.activeElement;
    if (!focused || focused === document.body) return undefined;
    const target = focused.matches(".sr-only")
      ? (focused.closest("label") ?? focused)
      : focused;
    const rect = target.getBoundingClientRect();
    const style = getComputedStyle(target);
    const ring =
      style.outlineStyle === "none"
        ? 0
        : Math.max(
            0,
            Number.parseFloat(style.outlineWidth) +
              Number.parseFloat(style.outlineOffset),
          );
    let top = 0;
    let bottom = innerHeight;
    for (
      let parent = target.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (getComputedStyle(parent).overflowY === "visible") continue;
      const bounds = parent.getBoundingClientRect();
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
    return {
      name:
        focused.getAttribute("aria-label") ??
        (focused.id || focused.textContent.trim()),
      cut: Math.max(top - (rect.top - ring), rect.bottom + ring - bottom),
    };
  });
}
