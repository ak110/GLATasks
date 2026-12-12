import {
  uniqueTestName,
  addTask,
  createListFromPage,
  setupTestList,
  cleanupTestList,
  toggleTaskAndWaitForUpdate,
} from "./helpers/common";
import { expectEmptyStateContrast } from "./helpers/empty-state-contrast";
import { test, expect } from "@playwright/test";

test.describe("todo-badge", () => {
  let listName: string;

  test.beforeEach(async ({ page, browser }) => {
    listName = `TODOバッジテスト_${uniqueTestName("e2e")}`;
    await setupTestList(browser, listName);
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
    await page.click(`[data-testid="list-select-btn"]:has-text("${listName}")`);
    await page
      .locator('[data-testid="task-add-form"]')
      .waitFor({ timeout: 15000 });
  });

  test.afterEach(async ({ browser }) => {
    await cleanupTestList(browser, listName);
  });

  function badgeLocator(page: import("@playwright/test").Page) {
    return page
      .locator('[data-testid="list-item"]')
      .filter({ hasText: listName })
      .locator('[data-testid="todo-badge"]');
  }

  test("TODOタスク作成で選択中も未選択でもバッジの件数が読める", async ({
    page,
    browser,
  }) => {
    const title = `TODO作成_${uniqueTestName("e2e")}`;
    await addTask(page, title, { todo: true });
    const badge = badgeLocator(page);
    await expect(badge).toHaveText("1", { timeout: 15000 });
    await expectEmptyStateContrast(badge);

    const otherList = uniqueTestName("切替先");
    try {
      await createListFromPage(page, otherList);
      await expect(badge).toHaveText("1");
      await expectEmptyStateContrast(badge);
    } finally {
      await cleanupTestList(browser, otherList);
    }
  });

  test("TODOタスク完了でバッジ件数が減少し0件で非表示になる", async ({
    page,
  }) => {
    const title = `TODO完了_${uniqueTestName("e2e")}`;
    await addTask(page, title, { todo: true });
    await expect(badgeLocator(page)).toBeVisible({ timeout: 15000 });

    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    const checkbox = taskRow.locator('input[type="checkbox"]');
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(badgeLocator(page)).not.toBeVisible({ timeout: 15000 });
  });

  test("完了済みTODOタスクのチェックを外すとバッジが復活する", async ({
    page,
  }) => {
    const title = `TODO復活_${uniqueTestName("e2e")}`;
    await addTask(page, title, { todo: true });
    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    const checkbox = taskRow.locator('input[type="checkbox"]');
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(badgeLocator(page)).not.toBeVisible({ timeout: 15000 });

    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(badgeLocator(page)).toHaveText("1", { timeout: 15000 });
  });

  test("通常タスクのみのリストはバッジが表示されない", async ({ page }) => {
    const title = `通常タスク_${uniqueTestName("e2e")}`;
    await addTask(page, title, { todo: false });
    await expect(
      page.locator('[data-testid="task-item"]').filter({ hasText: title }),
    ).toBeVisible({ timeout: 15000 });
    await expect(badgeLocator(page)).not.toBeVisible({ timeout: 15000 });
  });
});
