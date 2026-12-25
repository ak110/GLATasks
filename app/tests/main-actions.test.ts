import { expect, test } from "@playwright/test";

import { openCalories } from "./helpers/calorie-page";
import {
  cleanupTestList,
  createListFromPage,
  expectMainActionReachable,
  uniqueTestName,
} from "./helpers/common";
import { openPage } from "./helpers/page-scroll";
import { translateAutomatically } from "./helpers/translate-page";

test.describe("主な操作が実際に見えて押せる", () => {
  test("タスクの追加", async ({ page, browser }) => {
    const listName = uniqueTestName("主な操作");
    await openPage(page, "tasks");
    try {
      await createListFromPage(page, listName);
      const form = page.getByTestId("task-add-form");
      await form.locator("textarea").click();
      await expectMainActionReachable(
        page,
        form.locator('button[type="submit"]'),
      );
    } finally {
      await cleanupTestList(browser, listName);
    }
  });

  test("タイマーの追加と開始", async ({ page }) => {
    const name = uniqueTestName("主な操作");
    await openPage(page, "timers");
    await expectMainActionReachable(page, page.getByTestId("timer-add-btn"));
    await page.getByTestId("timer-add-btn").click();
    await page.getByTestId("timer-name-input").fill(name);
    await page.getByTestId("timer-base-time-input").fill("00:10:00");
    await page.getByTestId("timer-submit-btn").click();
    const card = page.getByTestId("timer-card").filter({ hasText: name });
    try {
      await expectMainActionReachable(
        page,
        card.getByTestId("timer-start-btn"),
      );
    } finally {
      await card.getByTestId("timer-delete-btn").click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "削除", exact: true })
        .click();
      await expect(card).toHaveCount(0);
    }
  });

  test("訳文のコピー", async ({ page }) => {
    await openPage(page, "translate");
    await translateAutomatically(page, "こんにちは", "[ja>en] こんにちは");
    await expectMainActionReachable(
      page,
      page.getByTestId("translate-copy-btn"),
    );
  });

  test("カロリーの記録の追加", async ({ page }) => {
    await openCalories(page);
    await expectMainActionReachable(
      page,
      page.getByRole("button", { name: "記録を追加", exact: true }),
    );
  });

  test("パスキーの追加", async ({ page }) => {
    await page.goto("/account/security");
    await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
    await expectMainActionReachable(page, page.getByTestId("passkey-add"));
  });

  test("共有からのタスクの追加", async ({ page }) => {
    await page.goto("/share/ingest?text=test");
    await expect(page.getByTestId("tag-editor-input")).toBeEnabled();
    await expectMainActionReachable(
      page,
      page.getByRole("button", { name: "タスクを追加" }),
    );
  });

  test.describe("未認証", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    for (const [path, name] of [
      ["/auth/login", "ログイン"],
      ["/auth/regist_user", "登録"],
      ["/auth/recover", "復旧コードで本人確認"],
    ] as const) {
      test(`${path}の「${name}」`, async ({ page }) => {
        await page.goto(path);
        await expect(page.getByTestId("passkey-submit")).toBeEnabled();
        await expectMainActionReachable(
          page,
          page.getByRole("button", { name, exact: true }),
        );
      });
    }
  });
});
