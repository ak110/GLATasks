import { expectButtonContrast } from "./helpers/empty-state-contrast";
import {
  uniqueTestName,
  setupTestList,
  cleanupTestList,
} from "./helpers/common";
import { test, expect, type Page } from "@playwright/test";

const LIST_NAME = `定期TODOテスト_${uniqueTestName("e2e")}`;

test.describe("schedule", () => {
  test.beforeAll(async ({ browser }) => {
    await setupTestList(browser, LIST_NAME);
  });

  test.afterAll(async ({ browser }) => {
    await cleanupTestList(browser, LIST_NAME);
  });

  test.beforeEach(async ({ page }) => {
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
  });

  async function openScheduleDialog(page: Page) {
    const listRow = page
      .locator('[data-testid="list-item"]')
      .filter({ hasText: LIST_NAME });
    await listRow.hover();
    await listRow.locator('[data-testid="list-menu-btn"]').click();
    await page.click('[data-testid="list-schedules-btn"]');
    await page.locator('[data-testid="schedule-dialog"]').waitFor({
      timeout: 15000,
    });
  }

  async function createWeeklySchedule(page: Page, title: string) {
    await page.click('[data-testid="schedule-add-btn"]');
    await page.fill('[data-testid="schedule-title-input"]', title);
    await page.locator('[data-testid="recurrence-editor"]').waitFor();
    await page
      .locator('[data-testid="recur-weekday-group"] button')
      .first()
      .click();
    await page.click('[data-testid="recur-submit-btn"]');
    await expect(
      page.locator('[data-testid="schedule-item"]').filter({ hasText: title }),
    ).toBeVisible({ timeout: 15000 });
  }

  test("定期TODOの曜日、現地時刻、終了日が再読込後も変わらない", async ({
    page,
  }) => {
    const title = uniqueTestName("現地時刻");
    await openScheduleDialog(page);
    await page.getByTestId("schedule-add-btn").click();
    await page.getByTestId("schedule-title-input").fill(title);
    const editor = page.getByTestId("recurrence-editor");
    const monday = editor.getByRole("button", { name: "月", exact: true });
    await monday.click();
    await editor.getByLabel("時刻").fill("00:15");
    await editor.getByRole("radio", { name: "日付指定" }).check();
    const endDate = editor.locator('input[type="date"]');
    await endDate.fill("2099-12-31");
    await page.getByTestId("recur-submit-btn").click();
    const item = page.getByTestId("schedule-item").filter({ hasText: title });
    await expect(item.getByTestId("schedule-summary")).toHaveText("毎週月曜日");
    await Promise.all([
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
      page.reload(),
    ]);
    await openScheduleDialog(page);
    await item.getByTestId("schedule-edit-btn").click();
    await expect(monday).toHaveAttribute("aria-pressed", "true");
    await expect(editor.getByLabel("時刻")).toHaveValue("00:15");
    await expect(endDate).toHaveValue("2099-12-31");
  });

  test("定期TODOの繰り返しの条件が空欄なら、保存せずその欄へ移る", async ({
    page,
  }) => {
    await openScheduleDialog(page);
    await page.getByTestId("schedule-add-btn").click();
    await page.getByTestId("schedule-title-input").fill(uniqueTestName("空欄"));
    await page.getByTestId("recur-freq-select").selectOption("YEARLY");
    const editor = page.getByTestId("recurrence-editor");
    await editor.getByRole("radio", { name: "回数指定" }).check();
    for (const label of ["間隔", "月", "日", "時刻", "繰り返す回数"]) {
      const field = editor.getByLabel(label, { exact: true });
      const value = await field.inputValue();
      await field.fill("");
      await page.getByTestId("recur-submit-btn").click();
      await expect(field).toBeFocused();
      await expect(editor).toBeVisible();
      await field.fill(value);
    }
  });

  test("定期TODOの作成とスケジュール一覧への表示", async ({ page }) => {
    const title = `週次TODO_${uniqueTestName("e2e")}`;
    await openScheduleDialog(page);
    await expectButtonContrast(page.getByTestId("schedule-add-btn"));
    await createWeeklySchedule(page, title);

    const item = page
      .locator('[data-testid="schedule-item"]')
      .filter({ hasText: title });
    await expect(
      item.locator('[data-testid="schedule-summary"]'),
    ).toContainText("曜日");
  });

  test("定期TODOの編集で繰り返し条件が更新される", async ({ page }) => {
    const title = `編集TODO_${uniqueTestName("e2e")}`;
    await openScheduleDialog(page);
    await createWeeklySchedule(page, title);

    const item = page
      .locator('[data-testid="schedule-item"]')
      .filter({ hasText: title });
    await item.locator('[data-testid="schedule-edit-btn"]').click();
    await page.locator('[data-testid="recurrence-editor"]').waitFor();
    await page.selectOption('[data-testid="recur-freq-select"]', "DAILY");
    await page.click('[data-testid="recur-submit-btn"]');

    await expect(item.locator('[data-testid="schedule-summary"]')).toHaveText(
      "毎日",
      { timeout: 15000 },
    );
  });

  test("定期TODOの無効化切替が一覧へ反映される", async ({ page }) => {
    const title = `無効化TODO_${uniqueTestName("e2e")}`;
    await openScheduleDialog(page);
    await createWeeklySchedule(page, title);

    const item = page
      .locator('[data-testid="schedule-item"]')
      .filter({ hasText: title });
    const toggle = item.getByRole("checkbox", {
      name: `「${title}」を有効にする`,
    });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(item.getByTestId("schedule-title")).toHaveClass(/text-hint/, {
      timeout: 15000,
    });
    await expect(toggle).not.toBeChecked();
  });

  test("定期TODOの削除で一覧から消える", async ({ page }) => {
    const title = `削除TODO_${uniqueTestName("e2e")}`;
    await openScheduleDialog(page);
    await createWeeklySchedule(page, title);

    const item = page
      .locator('[data-testid="schedule-item"]')
      .filter({ hasText: title });
    await item.locator('[data-testid="schedule-delete-btn"]').click();
    await page
      .locator('[role="dialog"] button:has-text("削除")')
      .last()
      .click();

    await expect(item).not.toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("schedule-add-btn")).toBeFocused();
  });

  test("定期TODOダイアログが aria-labelledby でアクセシブル名を持つ", async ({
    page,
  }) => {
    await openScheduleDialog(page);
    await expect(page.getByRole("dialog", { name: "定期TODO" })).toBeVisible();
  });
});
