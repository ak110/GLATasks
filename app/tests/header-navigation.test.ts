import { expect, test } from "@playwright/test";

import { openPage, PAGE_NAMES } from "./helpers/page-scroll";
import { expectReachable } from "./helpers/common";

const navigationElements = [
  { testId: "header-nav-tasks", text: "タスク" },
  { testId: "header-nav-separator", text: "|" },
  { testId: "header-nav-timers", text: "タイマー" },
  { testId: "header-nav-separator", text: "|" },
  { testId: "header-nav-translate", text: "翻訳" },
  { testId: "header-nav-separator", text: "|" },
  { testId: "header-nav-calories", text: "カロリー" },
] as const;

test.describe("ヘッダーのナビゲーション", () => {
  test("ヘッダーにGLATasksの文字を表示しない", async ({ page }) => {
    for (const name of PAGE_NAMES) {
      await openPage(page, name);
      await expect(page.locator("header")).not.toContainText("GLATasks");
    }
  });

  test("ナビゲーションが4項目とセパレーターを交互に並べる", async ({
    page,
  }) => {
    for (const name of PAGE_NAMES) {
      await openPage(page, name);
      const elements = await page
        .locator('header [data-testid^="header-nav"]')
        .evaluateAll((nodes) =>
          nodes.map((node) => ({
            testId: node.getAttribute("data-testid"),
            text: node.textContent?.replace(/\s/g, ""),
          })),
        );
      expect(elements, name).toEqual(navigationElements);
    }
  });

  test("ブラウザーが描く部品も、選んだ配色に切り替えた直後からそろう", async ({
    page,
  }) => {
    const html = page.locator("html");
    const themeSelect = page.getByTestId("theme-select");
    await page.emulateMedia({ colorScheme: "dark" });
    await openPage(page, "tasks");
    await expect(html).toHaveCSS("color-scheme", "dark");
    await expect(
      page.locator("header").getByTestId("theme-select"),
    ).toHaveCount(0);
    await page.getByTestId("account-menu-toggle").press("Enter");
    await page
      .getByRole("menuitem", { name: "設定", exact: true })
      .press("Enter");
    await expect(
      page.getByRole("heading", { name: "設定", exact: true }),
    ).toBeVisible();
    await expectReachable(page, themeSelect);
    await themeSelect.press("ArrowDown");
    await expect(html).toHaveCSS("color-scheme", "light");
    await page.reload();
    await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
    await expect(html).toHaveCSS("color-scheme", "light");
    await page.setViewportSize({ width: 320, height: 740 });
    await expectReachable(page, themeSelect);
    await themeSelect.selectOption("dark");
    await expect(html).toHaveCSS("color-scheme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(html).toHaveCSS("color-scheme", "dark");
    await themeSelect.selectOption("system");
    await expect(html).toHaveCSS("color-scheme", "light");
    await page.getByTestId("header-nav-tasks").click();
    await expect(page.getByTestId("search-input")).toBeVisible();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html).toHaveCSS("color-scheme", "dark");
  });

  test("現在の画面の項目だけをリンクにしない", async ({ page }) => {
    for (const currentPage of PAGE_NAMES) {
      await openPage(page, currentPage);
      for (const item of PAGE_NAMES) {
        const expectedTag = item === currentPage ? "SPAN" : "A";
        await expect(page.getByTestId(`header-nav-${item}`)).toHaveJSProperty(
          "tagName",
          expectedTag,
        );
      }
    }
  });

  test("タスク項目からタスク画面へ遷移できる", async ({ page }) => {
    await openPage(page, "timers");
    await page.getByTestId("header-nav-tasks").click();
    await expect(page).toHaveURL(/\/$/);
  });
});
