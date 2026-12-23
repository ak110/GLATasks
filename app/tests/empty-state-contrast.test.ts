import { expect, test } from "@playwright/test";
import { openCaloriesAsNewUser } from "./helpers/calorie-page";
import { addTask, createListFromPage, uniqueTestName } from "./helpers/common";
import { expectEmptyStateContrast } from "./helpers/empty-state-contrast";

test("空の一覧の案内が実際の背景に対して読める", async ({ browser }) => {
  const { context, page } = await openCaloriesAsNewUser(browser);
  try {
    for (const text of [
      "品目がありません",
      "この期間の記録はありません",
      "自動記録の設定はありません",
    ]) {
      await expectEmptyStateContrast(page.getByText(text, { exact: true }));
    }

    await Promise.all([
      page.goto("/timers"),
      page.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await expectEmptyStateContrast(
      page.getByText("タイマーがありません", { exact: true }),
    );
    await page.getByTestId("timer-add-btn").click();
    const timerName = uniqueTestName("空表示の確認");
    await page.getByTestId("timer-name-input").fill(timerName);
    await page.getByTestId("timer-base-time-input").fill("00:05:00");
    await page.getByTestId("timer-submit-btn").click();
    await expect(page.getByTestId("timer-card")).toContainText(timerName);
    await expect(
      page.getByText("タイマーがありません", { exact: true }),
    ).toHaveCount(0);

    await Promise.all([
      page.goto("/"),
      page.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await createListFromPage(page, uniqueTestName("空のタスク一覧"));
    const emptyTaskList = page.getByText("タスクはありません", { exact: true });
    await expectEmptyStateContrast(emptyTaskList);
    await addTask(page, "空ではなくなった一覧のタスク");
    await expect(emptyTaskList).toHaveCount(0);
  } finally {
    await context.close();
  }
});
