import { expect, type Locator } from "@playwright/test";

export async function expectEmptyStateContrast(
  message: Locator,
): Promise<void> {
  const page = message.page();
  try {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      const html = page.locator("html");
      if (colorScheme === "dark") {
        await expect(html).toHaveClass(/\bdark\b/);
      } else {
        await expect(html).not.toHaveClass(/\bdark\b/);
      }
      await expect(message).toBeVisible();
      const colors = await message.evaluate((element) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("描画色を読み取れません");

        const layers = [];
        for (
          let node: Element | null = element;
          node;
          node = node.parentElement
        ) {
          const style = getComputedStyle(node);
          if (style.backgroundImage !== "none" || style.opacity !== "1") {
            throw new Error("単色の背景と不透明な要素を前提とする試験です");
          }
          layers.push(style.backgroundColor);
        }
        const paint = (color: string) => {
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
        };
        const rgb = () =>
          [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
        function luminance(rgb: number[]): number {
          const [r, g, b] = rgb.map((value) => {
            const s = value / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }

        paint("white");
        for (const color of layers.reverse()) paint(color);
        const background = rgb();
        paint(getComputedStyle(element).color);
        const foreground = rgb();
        const a = luminance(foreground);
        const b = luminance(background);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        return {
          text: element.textContent?.trim(),
          foreground,
          background,
          ratio,
        };
      });
      console.log(
        `empty-state-contrast ${JSON.stringify({ colorScheme, ...colors })}`,
      );
      if (colorScheme === "light") {
        expect
          .soft(colors.ratio, `${colors.text}のコントラスト`)
          .toBeGreaterThanOrEqual(4.5);
      }
    }
  } finally {
    await page.emulateMedia({ colorScheme: "light" });
  }
}
