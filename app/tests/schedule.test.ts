import { expectButtonContrast } from "./helpers/empty-state-contrast";
import { retryEnabledToggle } from "./helpers/enabled-toggle";
import {
  requireBoundingBox,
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

  test("間隔の単位が頻度に合い、曜日を選ばない間だけ繰り返す曜日を示す", async ({
    page,
  }) => {
    // pyfltr: allow-comment — 日本では土曜日、UTCでは金曜日の時刻。
    await page.clock.setFixedTime(new Date("2026-12-26T03:00:00+09:00"));
    const title = uniqueTestName("曜日なし");
    await openScheduleDialog(page);
    await page.getByTestId("schedule-add-btn").click();
    await page.getByTestId("schedule-title-input").fill(title);
    const editor = page.getByTestId("recurrence-editor");
    const frequency = page.getByTestId("recur-freq-select");
    for (const [value, unit] of [
      ["DAILY", "日ごと"],
      ["MONTHLY", "か月ごと"],
      ["YEARLY", "年ごと"],
      ["WEEKLY", "週間ごと"],
    ] as const) {
      await frequency.selectOption(value);
      await expect(editor.getByText(unit, { exact: true })).toBeVisible();
    }

    const hint = editor.getByText("曜日を選ばないと、");
    const weekdays = editor.getByRole("group", { name: "曜日" });
    await expect(hint).toHaveText("曜日を選ばないと、毎週土曜日に繰り返します");
    await expect(weekdays).toHaveAccessibleDescription(/毎週土曜日/);
    const interval = editor.getByLabel("間隔");
    await interval.fill("");
    await expect(hint).toContainText("毎週土曜日");
    await interval.fill("2");
    await expect(hint).toHaveText("曜日を選ばないと、土曜日に繰り返します");

    const monday = weekdays.getByRole("button", { name: "月" });
    const time = editor.getByLabel("時刻");
    const before = await Promise.all([monday, time].map(requireBoundingBox));
    await monday.click();
    await expect(hint).toBeHidden();
    await expect(weekdays).toHaveAccessibleDescription("");
    expect(await Promise.all([monday, time].map(requireBoundingBox))).toEqual(
      before,
    );
    await monday.click();
    await expect(hint).toBeVisible();

    await page.getByTestId("recur-submit-btn").click();
    const item = page.getByTestId("schedule-item").filter({ hasText: title });
    await expect(item.getByTestId("schedule-summary")).toHaveText(
      "2週間ごとの土曜日",
    );
  });

  test("頻度と間隔を変えても、操作した欄と次の欄の位置が変わらない", async ({
    page,
  }) => {
    await openScheduleDialog(page);
    await page.getByTestId("schedule-add-btn").click();
    const editor = page.getByTestId("recurrence-editor");
    const frequency = page.getByTestId("recur-freq-select");
    const interval = editor.getByLabel("間隔");
    for (const width of [320, 360, 375, 390, 412, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const time = editor.getByLabel("時刻");
      await interval.fill("1");
      const before = await Promise.all(
        [frequency, interval, time].map(requireBoundingBox),
      );
      await interval.fill("2");
      expect(
        await Promise.all([frequency, interval, time].map(requireBoundingBox)),
        `${width}px 間隔`,
      ).toEqual(before);
      for (const value of ["DAILY", "MONTHLY", "YEARLY", "WEEKLY"]) {
        await frequency.selectOption(value);
        expect(
          await Promise.all([frequency, interval].map(requireBoundingBox)),
          `${width}px ${value}`,
        ).toEqual(before.slice(0, 2));
      }
    }
  });

  test("入力途中のタグを定期TODOの追加と編集で保存する", async ({ page }) => {
    await openScheduleDialog(page);
    const title = uniqueTestName("タグの保存");
    await page.getByTestId("schedule-add-btn").click();
    await page.getByTestId("schedule-title-input").fill(title);
    await page
      .locator('[data-testid="recur-weekday-group"] button')
      .first()
      .click();
    const item = page.getByTestId("schedule-item").filter({ hasText: title });
    for (const tag of ["朝", "昼"]) {
      await page.getByTestId("tag-editor-input").fill(tag);
      await page.getByTestId("recur-submit-btn").click();
      await item.getByTestId("schedule-edit-btn").click();
      await expect(
        page.getByTestId("tag-editor-current").filter({ hasText: tag }),
      ).toHaveCount(1);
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
    await retryEnabledToggle(toggle, "schedules.update", true);
    await expect(item.getByTestId("schedule-title")).toHaveClass(/text-hint/, {
      timeout: 15000,
    });
    await retryEnabledToggle(toggle, "schedules.update", false);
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
