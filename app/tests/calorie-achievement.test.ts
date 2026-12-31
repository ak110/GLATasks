import { test, expect } from "@playwright/test";
import { waitForSuccessfulMutationResponse } from "./helpers/common";
import {
  addItem,
  openCaloriesAsNewUser,
  confirmedDay,
  bulkCreate,
  bulkCreateBetween,
  addRecordNow,
  openRecordMenu,
} from "./helpers/calorie-page";
test.describe("calories achievement", () => {
  test("目標内の日が続くと達成状況を表示する", async ({ browser }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      await addItem(page, "目標内", "1000");
      await bulkCreate(page, "目標内", 8, 1);

      const block = page.getByTestId("calorie-achievement");
      await expect(block).toHaveAttribute("data-achieved", "true");
      await expect(page.getByTestId("calorie-achievement-streak")).toHaveText(
        "2日連続で目標内",
      );
      const days = page.getByTestId("calorie-achievement-day");
      await expect(days).toHaveCount(28);
      await expect(days.nth(0)).toHaveAttribute("data-status", "achieved");
      await expect(days.nth(0)).toHaveAttribute(
        "aria-label",
        new RegExp(`^${confirmedDay(1).replaceAll("-", "/")}`),
      );
      await expect(days.nth(1)).toHaveAttribute("data-status", "achieved");
      await expect(days.nth(2)).toHaveAttribute("data-status", "unrated");

      await page.setViewportSize({ width: 320, height: 800 });
      const order = page.getByTestId("calorie-achievement-order");
      await expect(order).toContainText("昨日 → 28日前（横にスクロール）");
      await expect(order).toBeInViewport();
      await expect(order).toHaveCSS("font-size", "14px");
      await expect(page.getByRole("heading", { name: "達成状況" })).toHaveCSS(
        "font-size",
        "16px",
      );
      const bulkCreateForm = page.getByTestId("calorie-bulk-create-form");
      await expect(bulkCreateForm.getByText("開始日")).toHaveCSS(
        "font-size",
        "16px",
      );
      await expect(page.getByLabel("品目名", { exact: true })).toHaveCSS(
        "font-size",
        "16px",
      );
      await expect
        .poll(() =>
          page
            .getByRole("main")
            .evaluate((element) =>
              Math.ceil(element.getBoundingClientRect().width),
            ),
        )
        .toBeLessThanOrEqual(320);
      const dayList = page.getByRole("list", {
        name: "直近28日の達成状況",
      });
      await expect
        .poll(() =>
          days.evaluateAll(
            (elements) =>
              new Set(
                elements.map((element) =>
                  Math.round(element.getBoundingClientRect().top),
                ),
              ).size,
          ),
        )
        .toBe(1);
      expect(
        await dayList.evaluate(
          (element) => element.scrollWidth > element.clientWidth,
        ),
      ).toBe(true);
      await dayList.evaluate((element) => {
        element.scrollLeft = element.scrollWidth;
      });
      await expect
        .poll(() => dayList.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
      await expect(days.nth(27)).toBeInViewport();

      const scrollHint = order.getByText("（横にスクロール）");
      for (const width of [540, 580, 639, 640, 768]) {
        await page.setViewportSize({ width, height: 800 });
        await expect
          .poll(async () => [
            await scrollHint.isVisible(),
            await dayList.evaluate(
              (element) => element.scrollWidth > element.clientWidth,
            ),
          ])
          .toEqual(width === 540 ? [true, true] : [false, false]);
      }
    } finally {
      await context.close();
    }
  });

  test("目標超過が続くと達成表示をしない", async ({ browser }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      await addItem(page, "超過", "2000");
      await bulkCreate(page, "超過", 8, 1);

      await expect(
        page.getByTestId("calorie-achievement-day").nth(1),
      ).toHaveAttribute("data-status", "missed");
      await expect(page.getByTestId("calorie-achievement")).toHaveAttribute(
        "data-achieved",
        "false",
      );
      await expect(
        page.getByTestId("calorie-achievement-streak"),
      ).not.toBeAttached();
      await expect(
        page.getByTestId("calorie-achievement-day").nth(0),
      ).toHaveAttribute("data-status", "missed");
    } finally {
      await context.close();
    }
  });

  test("日本時間の端末では、日本時間の午前4時からの記録だけを今日の分に数える", async ({
    browser,
  }) => {
    const { context, page } = await openCaloriesAsNewUser(browser, {
      timezoneId: "Asia/Tokyo",
    });
    try {
      const today = Date.now() + (9 - 4) * 3_600_000;
      const [yesterdayDate, todayDate] = [today - 86_400_000, today].map(
        (millis) => new Date(millis).toISOString().slice(0, 10),
      );
      await addItem(page, "昨日の夜食", "1000");
      await addItem(page, "今日の朝食", "100");
      await bulkCreateBetween(
        page,
        "昨日の夜食",
        yesterdayDate,
        yesterdayDate,
        "23:00",
      );
      await bulkCreateBetween(
        page,
        "今日の朝食",
        todayDate,
        todayDate,
        "04:00",
      );
      await expect(
        page.getByTestId("calorie-achievement-remaining"),
      ).toHaveText("今日はあと 1,515 kcal");
    } finally {
      await context.close();
    }
  });

  test("今日の摂取可能量が記録と目標変更に追随する", async ({ browser }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      const remaining = page.getByTestId("calorie-achievement-remaining");
      await expect(remaining).toHaveText("今日はあと 1,615 kcal");
      await page.setViewportSize({ width: 360, height: 800 });
      await expect(remaining).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("button", { name: "記録を追加", exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await addItem(page, "前の週", "1500");
      await addItem(page, "直近の週", "1000");
      await bulkCreate(page, "前の週", 14, 8);
      await bulkCreate(page, "直近の週", 7, 1);

      await expect(remaining).toHaveText("今日はあと 1,615 kcal");
      await expect(page.getByText(/先週より/)).toHaveCount(0);
      await expect(
        page.getByText("翌朝4時まで・7日平均の目標に基づく"),
      ).toHaveCount(0);
      await page.locator("#calorie-record-quantity").fill("2");
      await addRecordNow(page, "直近の週");
      await expect(remaining).toHaveText("今日はあと -385 kcal");

      await page.locator("#calorie-goal").fill("1000");
      const goalResponse = waitForSuccessfulMutationResponse(
        page,
        "users.updatePreferences",
      );
      await page
        .locator("#calorie-goal")
        .locator("..")
        .getByRole("button", { name: "保存" })
        .click();
      await goalResponse;
      await expect(remaining).toHaveText("今日はあと -1,000 kcal");
      await page.reload();
      await expect(remaining).toHaveText("今日はあと -1,000 kcal");

      await page.locator("#calorie-goal").fill("2500");
      const secondGoalResponse = waitForSuccessfulMutationResponse(
        page,
        "users.updatePreferences",
      );
      await page
        .locator("#calorie-goal")
        .locator("..")
        .getByRole("button", { name: "保存" })
        .click();
      await secondGoalResponse;
      await expect(remaining).toHaveText("今日はあと 500 kcal");
      await page.locator("#calorie-record-quantity").fill("500");
      await addRecordNow(page, "一時の食事");
      await expect(remaining).toHaveText("今日はあと 0 kcal");
      await page.setViewportSize({ width: 320, height: 800 });
      await expect(remaining).toBeInViewport();
    } finally {
      await context.close();
    }
  });

  test("明後日の食事を先に記録すると、食べた時点の集計と一覧の先頭の記録を確かめられ、削除で元に戻る", async ({
    browser,
  }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      const remaining = page.getByTestId("calorie-achievement-remaining");
      const rows = page.getByTestId("calorie-record-row");
      await page.locator("#calorie-record-quantity").fill("300");
      await addRecordNow(page, "今の食事");
      await expect(remaining).toHaveText("今日はあと 1,315 kcal");

      await page
        .locator("#calorie-record-datetime")
        .fill(`${confirmedDay(-2).replaceAll("-", "/")} 12:00`);
      await page.locator("#calorie-record-quantity").fill("700");
      await addRecordNow(page, "予定の食事");
      await expect(remaining).toHaveText("今日はあと 915 kcal");
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText("予定の食事");

      await openRecordMenu(rows.first());
      await rows.first().getByRole("menuitem", { name: "削除" }).click();
      const deleted = waitForSuccessfulMutationResponse(
        page,
        "calories.deleteRecord",
      );
      await page
        .getByRole("dialog", { name: "記録の削除" })
        .getByRole("button", { name: "削除", exact: true })
        .click();
      await deleted;
      await expect(remaining).toHaveText("今日はあと 1,315 kcal");
      await expect(rows).toHaveCount(1);
    } finally {
      await context.close();
    }
  });

  test("残量リングが目標比を示す", async ({ browser }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      await addItem(page, "少なめ", "800");
      await addItem(page, "多め", "1000");
      const arc = page.getByTestId("calorie-summary-ring-arc");

      await addRecordNow(page, "少なめ");
      await expect(arc).toHaveAttribute("stroke-dasharray", /^49\.\d 100$/);

      await addRecordNow(page, "多め");
      await expect(arc).toHaveAttribute("stroke-dasharray", "100 100");
      await expect(
        page.getByTestId("calorie-summary-ring"),
      ).toHaveAccessibleName(/^目標に対して11\d\.\d%$/);
    } finally {
      await context.close();
    }
  });
});
