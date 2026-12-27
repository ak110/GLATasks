import { expect, test } from "@playwright/test";

import {
  addItem,
  addRecordNow,
  openCaloriesAsNewUser,
  openItemMenu,
  openRecordMenu,
} from "./helpers/calorie-page";
import {
  addTask,
  cleanupTestList,
  createListFromPage,
  requireBoundingBox,
  uniqueTestName,
} from "./helpers/common";
import { expectGroupsReadable } from "./helpers/grouping";
import { openPage } from "./helpers/page-scroll";
import { openStubbedPage } from "./helpers/translate-page";

test.describe("ラベルと欄など一組のものが、次の組より近くにある", () => {
  test("タスクと定期TODO", async ({ page, browser }) => {
    const listName = uniqueTestName("間隔");
    await openPage(page, "tasks");
    try {
      await createListFromPage(page, listName);
      const row = await addTask(page, "間隔の確認");
      await expectGroupsReadable(page, "タスク");

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByTestId("task-add-form").locator("textarea").click();
      await row.getByTestId("task-edit-btn").click();
      await expectGroupsReadable(page, "タスクの編集");
      await page.keyboard.press("Escape");

      await page.setViewportSize({ width: 1280, height: 800 });
      const list = page.getByTestId("list-item").filter({ hasText: listName });
      await list.getByTestId("list-menu-btn").click();
      await page.getByTestId("list-schedules-btn").click();
      await page.getByTestId("schedule-add-btn").click();
      const editor = page.getByTestId("recurrence-editor");
      await page.getByTestId("recur-submit-btn").click();
      await expect(page.locator("#schedule-title-error")).toBeVisible();
      for (const frequency of ["WEEKLY", "YEARLY"]) {
        await page.getByTestId("recur-freq-select").selectOption(frequency);
        await expect(editor.getByLabel("日", { exact: true })).toHaveCount(
          frequency === "YEARLY" ? 1 : 0,
        );
        await expectGroupsReadable(page, `定期TODO-${frequency}`);
      }
    } finally {
      await cleanupTestList(browser, listName);
    }
  });

  test("タイマーの追加", async ({ page }) => {
    await openPage(page, "timers");
    await page.getByTestId("timer-add-btn").click();
    await page.getByTestId("timer-base-time-input").fill("x");
    await page.getByTestId("timer-submit-btn").click();
    await expect(page.locator("#timer-time-error")).toBeVisible();
    await expectGroupsReadable(page, "タイマーの追加");
  });

  test("翻訳", async ({ page }) => {
    await openStubbedPage(page);
    await expectGroupsReadable(page, "翻訳");
  });

  test("カロリー", async ({ browser }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      const name = "間隔の確認";
      await addItem(page, name);
      await page.locator("#calorie-record-item").fill("外食");
      await page.locator("#calorie-record-quantity").fill("450");
      await addRecordNow(page, "外食");
      await page.locator("#calorie-auto-time").fill("08:00");
      await page.locator("#calorie-auto-item").fill("ない品目");
      await page.getByRole("button", { name: "自動記録を追加" }).click();
      await expect(page.locator("#calorie-auto-item-error")).toBeVisible();
      await expectGroupsReadable(page, "自動記録の追加（誤り）");

      await page.locator("#calorie-auto-item").fill(name);
      await page.locator("#calorie-auto-quantity").fill("1");
      await page.getByRole("button", { name: "自動記録を追加" }).click();
      const autoRecord = page.getByTestId("calorie-auto-record-row");
      await expect(autoRecord).toBeVisible();
      await expectGroupsReadable(page, "カロリー");

      for (const [kind, button] of [
        ["create", "一括追加"],
        ["delete", "一括削除"],
      ]) {
        const form = page.getByTestId(`calorie-bulk-${kind}-form`);
        await form.getByLabel("開始日").fill("2026-08-01");
        await form.getByLabel("終了日").fill("2026-08-01");
        if (kind === "create") await form.getByLabel("時刻").fill("08:00");
        await form.getByLabel("品目").fill("ない品目");
        await form.getByRole("button", { name: button }).click();
        await expect(form.getByRole("alert")).toBeVisible();
        await expect(form.getByLabel("品目")).toBeFocused();
      }
      await expectGroupsReadable(page, "一括操作");

      const item = page.getByTestId("calorie-item-row");
      await openItemMenu(item);
      await item.getByRole("menuitem", { name: "編集" }).click();
      await expectGroupsReadable(page, "品目の編集");
      await page.keyboard.press("Escape");

      await autoRecord.getByTestId("calorie-auto-record-menu-btn").click();
      await autoRecord.getByRole("menuitem", { name: "編集" }).click();
      const autoDialog = page.getByRole("dialog", { name: "自動記録の編集" });
      await autoDialog.getByLabel("品目").fill("ない品目");
      await autoDialog.getByRole("button", { name: "保存" }).click();
      await expect(page.locator("#calorie-auto-item-error")).toBeVisible();
      await expectGroupsReadable(page, "自動記録の編集");
      await page.setViewportSize({ width: 1280, height: 800 });
      const label = await autoDialog
        .getByText("品目", { exact: true })
        .evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const { y, height } = range.getBoundingClientRect();
          return { y, height };
        });
      const input = await requireBoundingBox(autoDialog.getByLabel("品目"));
      expect(
        Math.abs(input.y + input.height / 2 - label.y - label.height / 2),
        "誤りの文が出ても、ラベルは欄の高さにそろう",
      ).toBeLessThan(2);
      await page.keyboard.press("Escape");

      const record = page.getByTestId("calorie-record-row");
      await openRecordMenu(record);
      await record.getByRole("menuitem", { name: "編集" }).click();
      const recordDialog = page.getByRole("dialog", { name: "記録の編集" });
      await recordDialog.getByLabel("品目").fill(name);
      await expectGroupsReadable(page, "記録の編集");
      await recordDialog
        .getByRole("button", { name: "通常項目に変換" })
        .click();
      await expect(page.locator("#calorie-conversion-quantity")).toBeVisible();
      await expectGroupsReadable(page, "通常項目への変換");
    } finally {
      await context.close();
    }
  });

  test("アカウント設定と共有", async ({ page }) => {
    await page.goto("/account/security");
    await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
    await page.getByTestId("new-password").fill("mismatch-password-1");
    await page.getByTestId("new-password-confirm").fill("mismatch-password-2");
    await page.getByTestId("password-set").click();
    await expect(page.getByTestId("new-password-error")).toBeVisible();
    await expectGroupsReadable(page, "アカウント設定");

    await page.goto("/share/ingest?text=test");
    await expect(page.getByTestId("tag-editor-input")).toBeEnabled();
    await expectGroupsReadable(page, "共有");
  });

  test.describe("未認証", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("ログイン・登録・復旧", async ({ page }) => {
      for (const path of [
        "/auth/login",
        "/auth/regist_user",
        "/auth/recover",
      ]) {
        await page.goto(path);
        await expect(page.getByTestId("passkey-submit")).toBeEnabled();
        await expectGroupsReadable(page, path);
      }
    });
  });
});
