import { expect, test } from "@playwright/test";

import { openPage, PAGE_NAMES } from "./helpers/page-scroll";

test.describe("狭い画面のヘッダーナビゲーション", () => {
  test.beforeEach(async ({ page }) => {
    await openPage(page, "tasks");
  });

  test("狭い画面でもセパレーターを表示する", async ({ page }) => {
    const separators = page.getByTestId("header-nav-separator");
    await expect(separators).toHaveCount(3);
    for (const separator of await separators.all()) {
      await expect(separator).toBeVisible();
    }
  });

  test("狭い画面ではナビゲーションのラベルを隠す", async ({ page }) => {
    for (const item of PAGE_NAMES) {
      const link = page.getByTestId(`header-nav-${item}`);
      await expect(link.locator("svg")).toBeVisible();
      expect((await link.innerText()).trim()).toBe("");
    }
  });
});
