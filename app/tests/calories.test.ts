import {
  advanceClockUntilVisible,
  uniqueTestName,
  requireBoundingBox,
  restoreDraftButton,
  isTrpcUrl,
  waitForSuccessfulMutationResponse,
} from "./helpers/common";
import { test, expect, type Locator } from "@playwright/test";
import { expectGroupsReadable } from "./helpers/grouping.ts";
import { readFile } from "node:fs/promises";
import { retryEnabledToggle } from "./helpers/enabled-toggle";
import {
  expectCalorieRecordPeriod,
  replaceRecordsResult,
  openCalories,
  openCaloriesAsNewUser,
  addItem,
  expectLabelPlacement,
  openRecordMenu,
  openItemMenu,
  createContext,
  addRecordNow,
  bulkCreate,
  confirmedDay,
} from "./helpers/calorie-page";

const recordsFailure = {
  error: {
    message: "Service Unavailable",
    code: -32603,
    data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
  },
};

test.describe("calories", () => {
  test.beforeEach(async ({ page }) => {
    await openCalories(page);
  });

  test("初期表示は全記録を取得せず、全期間の使用件数と古い記録を含むCSVを表示・出力する", async ({
    page,
  }) => {
    const itemName = uniqueTestName("全期間確認");
    const allRecordRequests: string[] = [];
    const observeRequest = (request: import("@playwright/test").Request) => {
      if (isTrpcUrl(request.url(), "calories.allRecords")) {
        allRecordRequests.push(request.url());
      }
    };
    page.on("request", observeRequest);
    try {
      await Promise.all([
        ...[
          "calories.items",
          "calories.autoRecords",
          "calories.records",
          "calories.summary",
        ].map((procedure) =>
          waitForSuccessfulMutationResponse(page, procedure),
        ),
        page.reload(),
      ]);
      await expect(
        page.getByRole("heading", { name: "カロリー" }),
      ).toBeVisible();
      expect(allRecordRequests).toEqual([]);
      await addItem(page, itemName, "123");
      await bulkCreate(page, itemName, 45, 45);
      await bulkCreate(page, itemName, 0, 0);
      const itemRow = page
        .getByTestId("calorie-item-row")
        .filter({ hasText: itemName });
      await expect(
        page.getByTestId("calorie-record-row").filter({ hasText: itemName }),
      ).toHaveCount(1);
      await openItemMenu(itemRow);
      const deleteItem = itemRow.getByRole("menuitem", { name: /削除/ });
      await expect(deleteItem).toBeDisabled();
      await expect(deleteItem).toContainText("記録2件で使用中");
      await page.keyboard.press("Escape");
      expect(allRecordRequests).toEqual([]);

      const exportResponse = waitForSuccessfulMutationResponse(
        page,
        "calories.allRecords",
      );
      const downloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "記録をエクスポート" }).click();
      await exportResponse;
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe("カロリー記録.csv");
      const downloadPath = await download.path();
      expect(downloadPath).not.toBeNull();
      const csv = await readFile(downloadPath!, "utf8");
      const itemLines = csv
        .split(/\r?\n/)
        .filter((line) => line.includes(itemName));
      expect(itemLines).toHaveLength(2);
      for (const daysAgo of [45, 0]) {
        const date = confirmedDay(daysAgo).replaceAll("-", "/");
        expect(itemLines).toContain(`${date} 12:00,${itemName},1,`);
      }
      expect(allRecordRequests).toHaveLength(1);
    } finally {
      page.off("request", observeRequest);
      await page.keyboard.press("Escape");
      const itemRow = page
        .getByTestId("calorie-item-row")
        .filter({ hasText: itemName });
      if ((await itemRow.count()) > 0) {
        const deleteForm = page.getByTestId("calorie-bulk-delete-form");
        await deleteForm.getByLabel("開始日").fill(confirmedDay(45));
        await deleteForm.getByLabel("終了日").fill(confirmedDay(0));
        await deleteForm.getByLabel("品目").fill(itemName);
        await deleteForm.getByRole("button", { name: "一括削除" }).click();
        const deleteRecords = waitForSuccessfulMutationResponse(
          page,
          "calories.bulkDeleteRecords",
        );
        await page
          .getByRole("dialog", { name: "記録の一括削除" })
          .getByRole("button", { name: "削除", exact: true })
          .click();
        await deleteRecords;
        await expect(
          page.getByRole("dialog", { name: "記録の一括削除" }),
        ).not.toBeVisible();
        await openItemMenu(itemRow);
        const deleteItem = itemRow.getByRole("menuitem", {
          name: "削除",
          exact: true,
        });
        await expect(deleteItem).toBeEnabled();
        await deleteItem.click();
        const deleteItemResponse = waitForSuccessfulMutationResponse(
          page,
          "calories.deleteItem",
        );
        await page
          .getByRole("dialog", { name: "品目の削除" })
          .getByRole("button", { name: "削除", exact: true })
          .click();
        await deleteItemResponse;
        await expect(itemRow).toHaveCount(0);
        await expect(
          page
            .getByRole("region", { name: "品目", exact: true })
            .getByRole("button", { name: "品目を追加", exact: true }),
        ).toBeFocused();
      }
    }
  });

  test("ヘッダーからカロリーへ移動できる", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: /カロリー/ }).click();
    await expect(page).toHaveURL(/\/calories$/);
    await expect(page.getByRole("heading", { name: "カロリー" })).toBeVisible();
  });

  test("集計カードは見出しと値を1行へ収め、残りの数値だけを強調し、左右の余白を上下均等にする", async ({
    page,
  }) => {
    const remaining = page.getByTestId("calorie-summary-remaining");
    const remainingValue = page.getByTestId("calorie-summary-remaining-value");
    await expect(remaining).toHaveText(/あと|超過/);

    for (const days of [1, 7, 28]) {
      const card = page.getByTestId(`calorie-summary-${days}`);
      const heading = await requireBoundingBox(card.getByRole("heading"));
      const value = await requireBoundingBox(card.locator("p").first());
      expect(heading.y, `${days}`).toBeLessThan(value.y + value.height);
      expect(value.y, `${days}`).toBeLessThan(heading.y + heading.height);
    }

    const averageSize = await page
      .getByTestId("calorie-summary-7")
      .locator("p")
      .evaluate((element) => getComputedStyle(element).fontSize);
    await expect(page.getByTestId("calorie-summary-pace")).toHaveCSS(
      "font-size",
      averageSize,
    );
    const fontSize = (element: Element) =>
      Number.parseFloat(getComputedStyle(element).fontSize);
    expect(await remainingValue.evaluate(fontSize)).toBeGreaterThan(
      await remaining.evaluate(fontSize),
    );
    await expect(remainingValue).toHaveCSS("font-weight", "700");
    await expect(remaining).toHaveCSS("font-weight", "400");

    const dailyCard = page.getByTestId("calorie-summary-1");
    const daily = await requireBoundingBox(dailyCard);
    const averageColumn = await requireBoundingBox(
      page.getByTestId("calorie-summary-7").locator(".."),
    );
    expect(Math.abs(daily.y - averageColumn.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(daily.height - averageColumn.height)).toBeLessThanOrEqual(
      1,
    );
    const top = await requireBoundingBox(
      dailyCard.getByRole("heading").locator(".."),
    );
    const bottom = await requireBoundingBox(remaining);
    const topGap = top.y - daily.y;
    const bottomGap = daily.y + daily.height - (bottom.y + bottom.height);
    expect(Math.abs(topGap - bottomGap)).toBeLessThanOrEqual(2);
  });

  test("保存の応答を待たずに、品目と記録を続けて追加・変更し、削除できる", async ({
    page,
  }) => {
    const prefix = `連続_${uniqueTestName("e2e")}`;
    const slowProcedures = [
      "calories.createItem",
      "calories.updateItem",
      "calories.createRecord",
    ];
    let saving = Promise.withResolvers<void>();
    await page.route(
      (url) =>
        slowProcedures.some((procedure) => isTrpcUrl(url.href, procedure)),
      async (route) => {
        await saving.promise;
        await route.continue();
      },
    );
    const itemName = page.locator("#calorie-item-name");
    const itemAdd = itemName
      .locator("..")
      .getByRole("button", { name: "品目を追加", exact: true });
    const names = [1, 2, 3].map((index) => `${prefix}_${index}`);
    for (const name of names) {
      await itemName.fill(name);
      await page.locator("#calorie-item-kcal").fill("100");
      await itemAdd.click();
      await expect(itemName).toHaveValue("");
      await expect(itemAdd).toBeEnabled();
    }
    await expect(page.getByTestId("busy-indicator").first()).toBeVisible();
    await expect(page.getByText("完了まで追加・変更できません")).toHaveCount(0);
    saving.resolve();
    for (const name of names)
      await expect(
        page.getByTestId("calorie-item-row").filter({ hasText: name }),
      ).toBeVisible();

    const recordItem = page.locator("#calorie-record-item");
    const recordAdd = recordItem
      .locator("xpath=ancestor::form")
      .getByRole("button", { name: "記録を追加", exact: true });
    saving = Promise.withResolvers<void>();
    for (const name of names) {
      await recordItem.fill(name);
      await recordAdd.click();
      await expect(recordItem).toHaveValue("");
    }
    saving.resolve();
    for (const name of names)
      await expect(
        page.getByTestId("calorie-record-row").filter({ hasText: name }),
      ).toHaveCount(1);

    saving = Promise.withResolvers<void>();
    for (const [index, name] of names.slice(0, 2).entries()) {
      const itemRow = page
        .getByTestId("calorie-item-row")
        .filter({ hasText: name });
      await openItemMenu(itemRow);
      await itemRow.getByRole("menuitem", { name: "編集" }).click();
      const itemDialog = page.getByRole("dialog", { name: "品目の編集" });
      await itemDialog.getByLabel("kcal").fill(String(200 + index));
      await itemDialog
        .getByRole("button", { name: "保存", exact: true })
        .click();
      await expect(itemDialog).toHaveCount(0);
    }
    saving.resolve();
    await expect(
      page
        .getByTestId("calorie-item-row")
        .filter({ hasText: names[0] })
        .getByRole("cell")
        .nth(1),
    ).toHaveText("200");
    await expect(
      page
        .getByTestId("calorie-item-row")
        .filter({ hasText: names[1] })
        .getByRole("cell")
        .nth(1),
    ).toHaveText("201");

    const recordRow = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: names[2] });
    const deleted = waitForSuccessfulMutationResponse(
      page,
      "calories.deleteRecord",
    );
    const pendingDelete = page.waitForEvent("request", (request) =>
      isTrpcUrl(request.url(), "calories.deleteRecord"),
    );
    const { promise, resolve: release } = Promise.withResolvers<void>();
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.deleteRecord"),
      async (route) => {
        await promise;
        await route.continue();
      },
    );
    await openRecordMenu(recordRow);
    await recordRow.getByRole("menuitem", { name: "削除" }).click();
    const dialog = page.getByRole("dialog", { name: "記録の削除" });
    try {
      const confirm = dialog.getByRole("button", { name: "削除", exact: true });
      await confirm.press("Enter");
      await pendingDelete;
      await expect(confirm).toBeFocused();
      await expect(confirm).toBeDisabled();
      await page.keyboard.press("Shift+Tab");
      await expect(
        dialog.getByRole("button", { name: "確認を閉じる" }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        recordRow.getByTestId("calorie-record-menu-btn"),
      ).toBeFocused();
    } finally {
      release();
    }
    await deleted;
    await expect(recordRow).toHaveCount(0);
    await expect(
      page
        .getByRole("region", { name: "記録", exact: true })
        .getByRole("button", { name: "記録を追加", exact: true }),
    ).toBeFocused();
    await expect(page.getByTestId("busy-indicator")).toHaveCount(0);
  });

  for (const auto of [false, true]) {
    const title = auto ? "自動記録の編集" : "品目の編集";
    test(`${title}の失敗を復元した欄に表示する`, async ({ page }, testInfo) => {
      const name = uniqueTestName("牛乳");
      await addItem(page, name);
      if (auto) {
        await page.locator("#calorie-auto-time").fill("08:15");
        await page.locator("#calorie-auto-item").fill(name);
        await page
          .getByRole("button", { name: "自動記録を追加", exact: true })
          .click();
      }
      const kind = auto ? "auto-record" : "item";
      const row = page
        .getByTestId(`calorie-${kind}-row`)
        .filter({ hasText: name });
      await row.getByTestId(`calorie-${kind}-menu-btn`).click();
      await row.getByRole("menuitem", { name: "編集" }).click();
      const dialog = page.getByRole("dialog", { name: title });
      const field = dialog.getByLabel(auto ? "数量" : "kcal");
      const procedure = auto
        ? "calories.updateAutoRecord"
        : "calories.updateItem";
      await page.route(
        (url) => isTrpcUrl(url.href, procedure),
        (route) => route.fulfill({ status: 500, body: "" }),
        { times: 1 },
      );
      await field.fill("123");
      await Promise.all([
        page.waitForResponse((res) => isTrpcUrl(res.url(), procedure)),
        field.press("Enter"),
      ]);
      await expect(dialog.getByRole("alert")).toBeVisible();
      await expect(field).toHaveValue("123");
      await page.screenshot({ path: testInfo.outputPath(kind + ".png") });
      await page.setViewportSize({ width: 320, height: 540 });
      await page.screenshot({ path: testInfo.outputPath(kind + "-320.png") });
      await expect(page.getByTestId("toast-error")).toHaveCount(0);
      await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await expectGroupsReadable(page, title);
      if (auto) await page.keyboard.press("Escape");
      else {
        await field.fill("124");
        await Promise.all([
          waitForSuccessfulMutationResponse(page, procedure),
          field.press("Enter"),
        ]);
        await expect(row.getByRole("cell").nth(1)).toHaveText("124");
      }
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("toast-error")).toHaveCount(0);
    });
  }

  test("先に送った品目の保存だけが失敗したとき、その品目を示して再送信できる", async ({
    page,
  }) => {
    const prefix = `失敗_${uniqueTestName("e2e")}`;
    let created = 0;
    const failing = Promise.withResolvers<void>();
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.createItem"),
      async (route) => {
        created++;
        if (created === 1) {
          await failing.promise;
          await route.abort();
          return;
        }
        await route.continue();
      },
    );
    const itemName = page.locator("#calorie-item-name");
    const itemAdd = itemName
      .locator("..")
      .getByRole("button", { name: "品目を追加", exact: true });
    const [failed, saved] = [`${prefix}_1`, `${prefix}_2`];
    for (const name of [failed, saved]) {
      await itemName.fill(name);
      await page.locator("#calorie-item-kcal").fill("100");
      await itemAdd.click();
      await expect(itemName).toHaveValue("");
    }
    await itemName.fill(`${prefix}_3`);
    failing.resolve();
    const unsaved = page.getByTestId("calorie-unsaved");
    await expect(unsaved.getByRole("alert")).toHaveText(
      `${failed}を保存できませんでした`,
    );
    await expect(
      unsaved.getByRole("button", { name: `${failed}を入力欄へ戻す` }),
    ).toBeDisabled();
    await expect(page.getByText("Failed to fetch")).toHaveCount(0);
    await expect(itemName).toHaveValue(`${prefix}_3`);
    await unsaved.getByRole("button", { name: `${failed}を再送信` }).click();
    await expect(unsaved).toHaveCount(0);
    await expect(itemName).toHaveValue(`${prefix}_3`);
    await itemName.fill("");
    for (const name of [failed, saved])
      await expect(
        page.getByTestId("calorie-item-row").filter({ hasText: name }),
      ).toHaveCount(1);
  });

  test("先の保存を保留したまま次の追加・変更を送れ、同じ行への変更は最後の値で保存される", async ({
    page,
  }) => {
    const holdFirst = async (procedure: string) => {
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let count = 0;
      await page.route(
        (url) => isTrpcUrl(url.href, procedure),
        async (route) => {
          count++;
          if (count === 1) await released;
          await route.continue();
        },
      );
      return { release, count: () => count };
    };
    const prefix = `保留_${uniqueTestName("e2e")}`;
    const [itemA, itemB] = [`${prefix}_A`, `${prefix}_B`];
    await addItem(page, itemA);
    await addItem(page, itemB);

    const autoCreate = await holdFirst("calories.createAutoRecord");
    const autoAdd = page
      .locator("form", { has: page.locator("#calorie-auto-item") })
      .getByRole("button", { name: "自動記録を追加", exact: true });
    for (const [time, item] of [
      ["07:10", itemA],
      ["07:20", itemB],
    ]) {
      await page.locator("#calorie-auto-time").fill(time);
      await page.locator("#calorie-auto-item").fill(item);
      await autoAdd.click();
      await expect(page.locator("#calorie-auto-item")).toHaveValue("");
    }
    await expect.poll(autoCreate.count).toBe(2);
    autoCreate.release();
    const autoRows = page.getByTestId("calorie-auto-record-row");
    await expect(autoRows.filter({ hasText: itemA })).toContainText("07:10");
    await expect(autoRows.filter({ hasText: itemB })).toContainText("07:20");

    const autoUpdate = await holdFirst("calories.updateAutoRecord");
    for (const [item, quantity] of [
      [itemA, "3"],
      [itemB, "4"],
    ]) {
      const row = autoRows.filter({ hasText: item });
      await row.getByTestId("calorie-auto-record-menu-btn").click();
      await row.getByRole("menuitem", { name: "編集" }).click();
      const dialog = page.getByRole("dialog", { name: "自動記録の編集" });
      await expectLabelPlacement(dialog, "品目", true);
      await dialog.getByLabel("数量").fill(quantity);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
    await expect.poll(autoUpdate.count).toBe(2);
    autoUpdate.release();

    await addRecordNow(page, itemA);
    await addRecordNow(page, itemB);
    const recordUpdate = await holdFirst("calories.updateRecord");
    for (const [item, quantity] of [
      [itemA, "5"],
      [itemB, "6"],
    ]) {
      const row = page
        .getByTestId("calorie-record-row")
        .filter({ hasText: item });
      await openRecordMenu(row);
      await row.getByRole("menuitem", { name: "編集" }).click();
      const dialog = page.getByRole("dialog", { name: "記録の編集" });
      await dialog.getByLabel("数量").fill(quantity);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
    await expect.poll(recordUpdate.count).toBe(2);
    recordUpdate.release();

    const itemUpdate = await holdFirst("calories.updateItem");
    const itemRow = page
      .getByTestId("calorie-item-row")
      .filter({ hasText: itemA });
    for (const kcal of ["300", "400"]) {
      await openItemMenu(itemRow);
      await itemRow.getByRole("menuitem", { name: "編集" }).click();
      const dialog = page.getByRole("dialog", { name: "品目の編集" });
      await dialog.getByLabel("kcal").fill(kcal);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      if (kcal === "300") await expect.poll(itemUpdate.count).toBe(1);
    }
    await expect(page.getByText("品目を保存中")).toBeAttached();
    expect(itemUpdate.count()).toBe(1);
    itemUpdate.release();
    await expect.poll(itemUpdate.count).toBe(2);
    await expect(page.getByTestId("busy-indicator")).toHaveCount(0);

    await openCalories(page);
    await expect(itemRow.getByRole("cell").nth(1)).toHaveText("400");
    await expect(
      autoRows.filter({ hasText: itemA }).getByRole("cell").nth(2),
    ).toHaveText("3");
    await expect(
      autoRows.filter({ hasText: itemB }).getByRole("cell").nth(2),
    ).toHaveText("4");
    for (const [item, quantity] of [
      [itemA, "5"],
      [itemB, "6"],
    ])
      await expect(
        page
          .getByTestId("calorie-record-row")
          .filter({ hasText: item })
          .getByRole("cell")
          .nth(2),
      ).toHaveText(quantity);
  });

  test("応答を受け取れなかった記録の追加と変更を自動で送り直し、記録を重複・後戻りさせない", async ({
    page,
  }) => {
    const itemName = `応答消失_${uniqueTestName("e2e")}`;
    await addItem(page, itemName);
    let created = 0;
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.createRecord"),
      async (route) => {
        created++;
        if (created === 1) {
          await route.fetch();
          await route.abort();
          return;
        }
        await route.continue();
      },
    );
    const recordItem = page.locator("#calorie-record-item");
    await recordItem.fill(itemName);
    await recordItem
      .locator("xpath=ancestor::form")
      .getByRole("button", { name: "記録を追加", exact: true })
      .click();
    await expect.poll(() => created, { timeout: 15_000 }).toBe(2);
    await expect(recordItem).toHaveValue("");
    const rows = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: itemName });
    await expect(rows).toHaveCount(1);
    await expect(page.getByTestId("calorie-unsaved")).toHaveCount(0);

    let updated = 0;
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.updateRecord"),
      async (route) => {
        updated++;
        if (updated === 1) {
          await released;
          await route.abort();
          return;
        }
        await route.continue();
      },
    );
    for (const quantity of ["2", "3"]) {
      await openRecordMenu(rows);
      await rows.getByRole("menuitem", { name: "編集" }).click();
      const dialog = page.getByRole("dialog", { name: "記録の編集" });
      await dialog.getByLabel("数量").fill(quantity);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
    release();
    await expect.poll(() => updated, { timeout: 15_000 }).toBe(3);
    await expect(page.getByTestId("busy-indicator")).toHaveCount(0);
    await expect(rows.getByTestId("unsent-icon")).toHaveCount(0);
    await expect(page.getByTestId("unsent-failures")).toHaveCount(0);
    await expect(page.getByTestId("calorie-unsaved")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await openCalories(page);
    await expect(rows).toHaveCount(1);
    await expect(rows.getByRole("cell").nth(2)).toHaveText("3");
    expect(created).toBe(2);
  });

  test("自動記録を追加し、ONとOFFを切り替えて削除できる", async ({ page }) => {
    const itemName = `自動_${uniqueTestName("e2e")}`;
    await addItem(page, itemName);
    await page.locator("#calorie-auto-time").fill("08:15");
    await page.locator("#calorie-auto-item").fill(itemName);
    await page.locator("#calorie-auto-quantity").fill("2");
    const createResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.createAutoRecord",
    );
    await page
      .locator("form", { has: page.locator("#calorie-auto-item") })
      .getByRole("button", { name: "自動記録を追加", exact: true })
      .click();
    await createResponse;
    const row = page
      .getByTestId("calorie-auto-record-row")
      .filter({ hasText: itemName });
    await expect(row).toContainText("08:15");
    const enabled = row.getByTestId("calorie-auto-record-enabled");
    await retryEnabledToggle(enabled, "calories.updateAutoRecord", true);
    await retryEnabledToggle(enabled, "calories.updateAutoRecord", false);

    const deleteResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.deleteAutoRecord",
    );
    await row.getByTestId("calorie-auto-record-menu-btn").click();
    await row.getByRole("menuitem", { name: "削除" }).click();
    await page
      .getByRole("dialog", { name: "自動記録の削除" })
      .getByRole("button", { name: "削除", exact: true })
      .click();
    await deleteResponse;
    await expect(row).toHaveCount(0);
    await expect(
      page
        .getByRole("region", { name: "自動記録", exact: true })
        .getByRole("button", { name: "自動記録を追加", exact: true }),
    ).toBeFocused();
  });

  test("幅320でも記録と自動記録の表の見出しと値が各列の幅に収まる", async ({
    page,
  }) => {
    const itemName = `狭幅_${uniqueTestName("e2e")}`;
    await addItem(page, itemName, "1200");
    await page.locator("#calorie-record-quantity").fill("3");
    await addRecordNow(page, itemName);
    await page.setViewportSize({ width: 320, height: 800 });

    const fitsInCell = (cell: Locator) =>
      expect
        .poll(() =>
          cell.evaluate(
            (element) =>
              element.clientWidth > 0 &&
              element.scrollWidth <= element.clientWidth,
          ),
        )
        .toBe(true);

    for (const titleId of [
      "#calorie-records-title",
      "#calorie-auto-records-title",
    ]) {
      const headers = page
        .locator("section", { has: page.locator(titleId) })
        .locator("thead tr")
        .first()
        .locator("th");
      for (const header of await headers.all()) {
        await fitsInCell(header);
      }
    }
    const cells = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: itemName })
      .locator("td");
    for (const index of [0, 2, 3]) {
      await fitsInCell(cells.nth(index));
    }
    await expect(cells.nth(3)).toHaveText("3600");
  });

  test("狭い画面でも、記録・自動記録・品目の表の品目名と備考が過度に折り返さず、0件の案内が中央にそろう", async ({
    browser,
  }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      const expectEmptyCentered = async (regionNames: string[]) => {
        for (const regionName of regionNames) {
          const table = page
            .getByRole("region", { name: regionName, exact: true })
            .locator("table");
          const cell = table.locator("tbody td[colspan]");
          await expect(cell, regionName).toBeVisible();
          const tableBox = await requireBoundingBox(table);
          const cellBox = await requireBoundingBox(cell);
          expect(
            Math.abs(cellBox.width - tableBox.width),
            `${regionName}: セル幅が表幅と一致`,
          ).toBeLessThanOrEqual(2);
          const textCenter = await cell.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const rect = range.getBoundingClientRect();
            return rect.left + rect.width / 2;
          });
          const tableCenter = tableBox.x + tableBox.width / 2;
          expect(
            Math.abs(textCenter - tableCenter),
            `${regionName}: 文字の中央が表の中央と一致`,
          ).toBeLessThanOrEqual(2);
        }
      };

      await page.setViewportSize({ width: 320, height: 800 });
      await expectEmptyCentered(["記録", "品目", "自動記録"]);

      const itemName = "社食の日替わり定食";
      const itemNote =
        "主菜は日替わりで魚か肉を選べる。ご飯は大盛り無料、味噌汁と小鉢が2品付き。";
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.locator("#calorie-item-note").fill(itemNote);
      await addItem(page, itemName, "720");
      await addRecordNow(page, itemName);
      await page.locator("#calorie-auto-time").fill("08:15");
      await page.locator("#calorie-auto-item").fill(itemName);
      await page
        .getByRole("button", { name: "自動記録を追加", exact: true })
        .click();
      await expect(page.getByTestId("calorie-auto-record-row")).toHaveCount(1);

      for (const width of [305, 360, 390]) {
        await page.setViewportSize({ width, height: 800 });
        for (const testId of [
          "calorie-record-row",
          "calorie-auto-record-row",
          "calorie-item-row",
        ]) {
          const row = page.getByTestId(testId);
          await expect(row).toHaveCount(1);
          const lines = await row
            .getByRole("cell", { name: itemName })
            .first()
            .evaluate((cell) => {
              const range = document.createRange();
              range.selectNodeContents(cell);
              return new Set(
                [...range.getClientRects()].map(({ bottom }) =>
                  Math.round(bottom),
                ),
              ).size;
            });
          expect(lines, `${testId} w=${width}`).toBeLessThanOrEqual(2);
          if (testId !== "calorie-item-row") {
            expect(
              (await requireBoundingBox(row)).height,
              `${testId} w=${width}`,
            ).toBeLessThanOrEqual(80);
          }
        }
        const itemRow = page.getByTestId("calorie-item-row");
        const noteCell = itemRow.getByRole("cell", { name: itemNote });
        await expect(noteCell).toHaveText(itemNote);
        const noteFits = await noteCell.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        );
        expect(noteFits, `itemNote w=${width}`).toBe(true);
        if (width >= 360) {
          expect(
            (await requireBoundingBox(itemRow)).height,
            `calorie-item-row w=${width}`,
          ).toBeLessThanOrEqual(160);
        }
      }

      const longItemName =
        "プロテインバー チョコレート味 たんぱく質30g入り大袋";
      await page.setViewportSize({ width: 1280, height: 800 });
      await addItem(page, longItemName, "210");
      await addRecordNow(page, longItemName);
      await page.locator("#calorie-auto-time").fill("15:00");
      await page.locator("#calorie-auto-item").fill(longItemName);
      await page
        .getByRole("button", { name: "自動記録を追加", exact: true })
        .click();
      await expect(page.getByTestId("calorie-auto-record-row")).toHaveCount(2);

      for (const width of [640, 767, 768, 895, 896, 1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        const region = (name: string) =>
          requireBoundingBox(page.getByRole("region", { name, exact: true }));
        for (const [left, right] of [
          ["記録", "品目"],
          ["自動記録", "一括操作"],
        ] as const) {
          const [leftBox, rightBox] = [await region(left), await region(right)];
          if (width >= 768) {
            expect(rightBox.y, `${right} w=${width}`).toBe(leftBox.y);
            expect(rightBox.x, `${right} w=${width}`).toBeGreaterThan(
              leftBox.x + leftBox.width,
            );
          } else {
            expect(rightBox.y, `${right} w=${width}`).toBeGreaterThan(
              leftBox.y + leftBox.height,
            );
          }
        }
        const title = await requireBoundingBox(
          page.getByRole("heading", { level: 1 }),
        );
        const goal = await requireBoundingBox(page.locator("#calorie-goal"));
        expect(goal.y, `1日目標 w=${width}`).toBeCloseTo(title.y, 0);
        for (const testId of [
          "calorie-bulk-create-form",
          "calorie-bulk-delete-form",
        ]) {
          const form = page.getByTestId(testId);
          const cell = (await requireBoundingBox(form)).width / 2;
          for (const input of await form.locator("input").all())
            expect(
              (await requireBoundingBox(input)).width,
              `${testId} w=${width}`,
            ).toBeLessThan(cell);
        }
        const itemRow = page
          .getByTestId("calorie-item-row")
          .filter({ hasText: itemName });
        for (const text of [itemName, itemNote]) {
          const cell = itemRow.getByRole("cell", { name: text, exact: true });
          const state = await cell.evaluate((el) => ({
            fits: el.scrollWidth <= el.clientWidth + 1,
            textOverflow: getComputedStyle(el).textOverflow,
          }));
          expect(state.fits, `item cell w=${width}`).toBe(true);
          expect(state.textOverflow, `item cell w=${width}`).not.toBe(
            "ellipsis",
          );
        }
        expect(
          (await requireBoundingBox(itemRow)).height,
          `calorie-item-row w=${width}`,
        ).toBeLessThanOrEqual(width === 640 ? 120 : width === 896 ? 230 : 180);

        for (const testId of [
          "calorie-record-row",
          "calorie-auto-record-row",
          "calorie-item-row",
        ]) {
          const row = page
            .getByTestId(testId)
            .filter({ hasText: longItemName });
          const cell = row.getByRole("cell", {
            name: longItemName,
            exact: true,
          });
          const state = await cell.evaluate((el) => {
            const inner = el.querySelector("span span");
            const target = inner ?? el;
            return {
              cellFits: el.scrollWidth <= el.clientWidth + 1,
              targetFits: target.scrollWidth <= target.clientWidth + 1,
              textOverflow: getComputedStyle(target).textOverflow,
            };
          });
          expect(state.cellFits, `${testId} cell w=${width}`).toBe(true);
          expect(state.targetFits, `${testId} target w=${width}`).toBe(true);
          expect(state.textOverflow, `${testId} w=${width}`).not.toBe(
            "ellipsis",
          );
        }
      }

      await page.setViewportSize({ width: 320, height: 800 });
      await page.locator("#calorie-item-name").fill("該当しない品目");
      await expectEmptyCentered(["記録", "品目"]);
    } finally {
      await context.close();
    }
  });

  test("期間を指定して記録を一括追加し、一括削除できる", async ({ page }) => {
    const itemName = `一括_${uniqueTestName("e2e")}`;
    await addItem(page, itemName);
    const records = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: itemName });
    const status = page.getByTestId("calorie-bulk-status");

    const day = (offset: number) => {
      const date = new Date(Date.now() - offset * 24 * 60 * 60 * 1000);
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    const createForm = page.getByTestId("calorie-bulk-create-form");
    await createForm.getByLabel("開始日").fill(day(3));
    await createForm.getByLabel("終了日").fill(day(1));
    await createForm.getByLabel("時刻").fill("07:00");
    await createForm.getByLabel("品目").fill(itemName);
    const createResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.bulkCreateRecords",
    );
    await createForm.getByRole("button", { name: "一括追加" }).click();
    await createResponse;
    await expect(status).toHaveText("3件の記録を追加しました");
    await expect(records).toHaveCount(3);

    const deleteForm = page.getByTestId("calorie-bulk-delete-form");
    await deleteForm.getByLabel("開始日").fill(day(2));
    await deleteForm.getByLabel("終了日").fill(day(1));
    await deleteForm.getByLabel("品目").fill(itemName);
    await deleteForm.getByRole("button", { name: "一括削除" }).click();
    const deleteResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.bulkDeleteRecords",
    );
    await page
      .getByRole("dialog", { name: "記録の一括削除" })
      .getByRole("button", { name: "削除", exact: true })
      .click();
    await deleteResponse;
    await expect(status).toHaveText("2件の記録を削除しました");
    await expect(records).toHaveCount(1);
  });

  for (const width of [1280, 393]) {
    test(`記録と品目をダイアログで編集できる（幅${width}）`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 851 });
      const itemName = `食品_${uniqueTestName("e2e")}`;
      const renamed = `${itemName}_変更`;
      await addItem(page, itemName, "120");

      await page.locator("#calorie-record-item").fill(itemName);
      await page.locator("#calorie-record-quantity").fill("2");
      const createResponse = waitForSuccessfulMutationResponse(
        page,
        "calories.createRecord",
      );
      await page
        .locator("#calorie-record-item")
        .locator("xpath=ancestor::form")
        .getByRole("button", { name: "記録を追加", exact: true })
        .click();
      await createResponse;
      const recordRow = page
        .getByTestId("calorie-record-row")
        .filter({ hasText: itemName });
      await expect(recordRow.getByRole("cell").nth(3)).toHaveText("240");

      await openRecordMenu(recordRow);
      await recordRow.getByRole("menuitem", { name: "編集" }).click();
      const recordDialog = page.getByRole("dialog", { name: "記録の編集" });
      await expect(recordDialog).toBeVisible();
      const sideBySide = width === 1280;
      for (const label of ["日時", "品目", "数量"]) {
        await expectLabelPlacement(recordDialog, label, sideBySide);
      }
      const dialogBox = await requireBoundingBox(recordDialog);
      const convertBox = await requireBoundingBox(
        recordDialog.getByRole("button", { name: "一時項目に変換" }),
      );
      const submitBox = await requireBoundingBox(
        recordDialog.getByRole("button", { name: "保存", exact: true }),
      );
      expect(convertBox.x - dialogBox.x).toBeLessThan(
        dialogBox.x + dialogBox.width - (convertBox.x + convertBox.width),
      );
      expect(
        dialogBox.x + dialogBox.width - (submitBox.x + submitBox.width),
      ).toBeLessThan(submitBox.x - dialogBox.x);
      await expect(
        recordDialog.getByLabel("品目", { exact: true }),
      ).toHaveValue(itemName);
      await expect(recordDialog.getByLabel("数量")).toHaveValue("2");
      await recordDialog.getByLabel("数量").fill("9");
      await recordDialog.getByRole("button", { name: "閉じる" }).click();
      await expect(recordDialog).toHaveCount(0);
      await expect(recordRow.getByRole("cell").nth(3)).toHaveText("240");
      await openRecordMenu(recordRow);
      await recordRow.getByRole("menuitem", { name: "編集" }).click();
      await expect(recordDialog.getByLabel("数量")).toHaveValue("2");
      await expect(restoreDraftButton(recordDialog)).toBeVisible();
      await recordDialog.getByLabel("数量").fill("3");
      const updateRecordResponse = waitForSuccessfulMutationResponse(
        page,
        "calories.updateRecord",
      );
      await recordDialog
        .getByRole("button", { name: "保存", exact: true })
        .click();
      await updateRecordResponse;
      await expect(recordDialog).toHaveCount(0);
      await expect(recordRow.getByRole("cell").nth(3)).toHaveText("360");

      const itemRow = page
        .getByTestId("calorie-item-row")
        .filter({ hasText: itemName });
      await openItemMenu(itemRow);
      await itemRow.getByRole("menuitem", { name: "編集" }).click();
      const itemDialog = page.getByRole("dialog", { name: "品目の編集" });
      await expect(itemDialog).toBeVisible();
      for (const label of ["品目名", "kcal", "備考"]) {
        await expectLabelPlacement(itemDialog, label, sideBySide);
      }
      await expect(itemDialog.getByLabel("品目名")).toHaveValue(itemName);
      await expect(itemDialog.getByLabel("kcal", { exact: true })).toHaveValue(
        "120",
      );
      await itemDialog.getByLabel("品目名").fill("");
      await itemDialog.getByLabel("品目名").pressSequentially("保存しない品目");
      await page.keyboard.press("Escape");
      await expect(itemDialog).toHaveCount(0);
      await expect(itemRow).toContainText(itemName);
      await openItemMenu(itemRow);
      await itemRow.getByRole("menuitem", { name: "編集" }).click();
      await expect(itemDialog.getByLabel("品目名")).toHaveValue(itemName);
      await expect(restoreDraftButton(itemDialog)).toBeVisible();
      await itemDialog.getByLabel("品目名").fill(renamed);
      const updateItemResponse = waitForSuccessfulMutationResponse(
        page,
        "calories.updateItem",
      );
      await itemDialog
        .getByRole("button", { name: "保存", exact: true })
        .click();
      await updateItemResponse;
      await expect(itemDialog).toHaveCount(0);
      await expect(recordRow).toContainText(renamed);

      const deleteResponse = waitForSuccessfulMutationResponse(
        page,
        "calories.deleteRecord",
      );
      await openRecordMenu(recordRow);
      await recordRow.getByRole("menuitem", { name: "削除" }).click();
      await page
        .getByRole("dialog")
        .last()
        .getByRole("button", { name: "削除", exact: true })
        .click();
      await deleteResponse;
      await expect(recordRow).toHaveCount(0);
    });
  }

  test("離れた記録をコピーすると入力欄と追加ボタンが画面に収まる", async ({
    browser,
  }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    try {
      const rows = Array.from({ length: 72 }, (_, i) => {
        const day = new Date();
        day.setDate(day.getDate() - Math.floor(i / 3));
        return (
          day.toISOString().slice(0, 10).replaceAll("-", "/") +
          " 12:00,食事" +
          (i % 3) +
          ",120,1"
        );
      });
      await page.getByTestId("calorie-records-import").setInputFiles({
        name: "records.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(["日時,品目,数量,一時項目", ...rows].join("\r\n")),
      });
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "取り込む" })
        .click();
      const records = page.getByTestId("calorie-record-row");
      const item = page.locator("#calorie-record-item");
      for (const width of [1280, 360]) {
        await page.setViewportSize({
          width,
          height: width === 360 ? 740 : 720,
        });
        for (const n of [4, 10, 15, 31]) {
          await expect(records).toHaveCount(72);
          const row = records.nth(n - 1);
          await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
          await openRecordMenu(row);
          await row.getByTestId("calorie-record-copy").press("Enter");
          await expect(item).toHaveValue(/食事/);
          await expect(item).toBeInViewport({ ratio: 1 });
          await expect(
            page.getByRole("button", { name: "記録を追加", exact: true }),
          ).toBeInViewport({ ratio: 1 });
          await item.fill("");
        }
      }
    } finally {
      await context.close();
    }
  });
  test("過去行を現在日時でコピーでき、前の30日を表示できる", async ({
    page,
  }) => {
    const openedAt = await page.evaluate(() => performance.timeOrigin);
    const initialPeriod = await expectCalorieRecordPeriod(page, 0, openedAt);
    const itemName = `コピー_${uniqueTestName("e2e")}`;
    await addItem(page, itemName);
    const pastDateTime = await page.evaluate(() => {
      const date = new Date();
      date.setDate(date.getDate() - 45);
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} 12:00`;
    });
    await page.locator("#calorie-record-datetime").fill(pastDateTime);
    await page.locator("#calorie-record-item").fill(itemName);
    const createResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.createRecord",
    );
    await page
      .locator("#calorie-record-item")
      .locator("xpath=ancestor::form")
      .getByRole("button", { name: "記録を追加", exact: true })
      .click();
    await createResponse;

    const beforeHistory = await page.evaluate(() => history.length);
    const previous = page.getByRole("button", { name: "前の30日" });
    const previousAt = Date.now();
    await previous.press("Enter");
    await expect(page).toHaveURL(/\/calories\?window=1$/);
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);
    await expectCalorieRecordPeriod(page, 1, previousAt);
    await expect(previous).toBeFocused();
    await expect(
      page.getByTestId("calorie-record-row").filter({ hasText: itemName }),
    ).toBeVisible();
    const copiedRow = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: itemName });
    await openRecordMenu(copiedRow);
    await copiedRow.getByTestId("calorie-record-copy").click();
    await expect(page.locator("#calorie-record-item")).toHaveValue(itemName);
    await expect(page.locator("#calorie-record-datetime")).not.toHaveValue(
      pastDateTime,
    );

    const nextAt = Date.now();
    await page.getByRole("button", { name: "次の30日" }).click();
    await expect(page).toHaveURL(/\/calories$/);
    await expectCalorieRecordPeriod(page, 0, nextAt, initialPeriod);

    const maximumAt = Date.now();
    await page.goto("/calories?window=120");
    await expect(page.getByText("この期間の記録はありません")).toBeVisible();
    await expectCalorieRecordPeriod(page, 120, maximumAt);
    await expect(page.getByRole("button", { name: "前の30日" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "次の30日" })).toBeEnabled();

    const invalidAt = Date.now();
    await page.goto("/calories?keep=other&window=121#calorie-records-title");
    await expect(page).toHaveURL(
      /\/calories\?keep=other#calorie-records-title$/,
    );
    const defaultPeriod = await expectCalorieRecordPeriod(page, 0, invalidAt);

    const preservedAt = Date.now();
    await previous.click();
    await expect(page).toHaveURL(
      /\/calories\?keep=other&window=1#calorie-records-title$/,
    );
    await expectCalorieRecordPeriod(page, 1, preservedAt);
    await page.getByTestId("header-nav-timers").click();
    await expect(page).toHaveURL(/\/timers$/);
    const headerAt = Date.now();
    await page.getByRole("link", { name: "カロリー" }).click();
    await expect(page).toHaveURL(/\/calories$/);
    await expectCalorieRecordPeriod(page, 0, headerAt, defaultPeriod);
  });

  test("記録の取得だけが自動再試行も含めて失敗したとき、キーボードだけで再試行して記録欄の操作を続けられる", async ({
    page,
  }) => {
    await page.clock.install();
    const itemName = `取得失敗_${uniqueTestName("e2e")}`;
    await addItem(page, itemName);
    const pastDateTime = await page.evaluate(() => {
      const date = new Date();
      date.setDate(date.getDate() - 45);
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} 12:00`;
    });
    await page.locator("#calorie-record-datetime").fill(pastDateTime);
    await page.locator("#calorie-record-item").fill(itemName);
    const createResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.createRecord",
    );
    await page
      .locator("#calorie-record-item")
      .locator("xpath=ancestor::form")
      .getByRole("button", { name: "記録を追加", exact: true })
      .click();
    await createResponse;

    let failRecords = false;
    let failedRequests = 0;
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.records"),
      async (route) => {
        if (!failRecords) {
          await route.continue();
          return;
        }
        failedRequests++;
        await replaceRecordsResult(route, recordsFailure);
      },
    );
    const previous = page.getByRole("button", { name: "前の30日" });
    const next = page.getByRole("button", { name: "次の30日" });
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "記録を取得できませんでした。" });
    const retry = alert.getByRole("button", { name: "再試行" });
    const pastRow = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: itemName });

    failRecords = true;
    await previous.press("Enter");
    await advanceClockUntilVisible(page, alert, 1_000);
    await expect(
      alert.getByText("記録を取得できませんでした。", { exact: true }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Service Unavailable");
    expect(failedRequests).toBeGreaterThanOrEqual(2);
    await expect(retry).toBeFocused();

    const failedBeforeRetry = failedRequests;
    await page.keyboard.press("Enter");
    await expect.poll(() => failedRequests).toBeGreaterThan(failedBeforeRetry);
    await advanceClockUntilVisible(
      page,
      alert.getByRole("button", { name: "再試行", disabled: false }),
      1_000,
    );
    await expect(retry).toBeFocused();

    failRecords = false;
    const recoveredAt = Date.now();
    await page.keyboard.press("Enter");
    await expect(alert).toHaveCount(0);
    await expect(page).toHaveURL(/\/calories\?window=1$/);
    await expectCalorieRecordPeriod(page, 1, recoveredAt);
    await expect(pastRow).toBeVisible();
    await expect(previous).toBeFocused();

    const previousAt = Date.now();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/calories\?window=2$/);
    await expectCalorieRecordPeriod(page, 2, previousAt);
    await expect(previous).toBeFocused();

    const reloadedAt = Date.now();
    await page.reload();
    await expectCalorieRecordPeriod(page, 2, reloadedAt);
    failRecords = true;
    await next.press("Enter");
    await advanceClockUntilVisible(page, alert, 1_000);
    await expect(retry).toBeFocused();
    failRecords = false;
    const forwardAt = Date.now();
    await page.keyboard.press("Enter");
    await expect(alert).toHaveCount(0);
    await expect(page).toHaveURL(/\/calories\?window=1$/);
    await expectCalorieRecordPeriod(page, 1, forwardAt);
    await expect(pastRow).toBeVisible();
    await expect(next).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/calories$/);
  });

  test("記録の取得で応答を復号できないときは再読み込みを案内し、再試行もできる", async ({
    page,
  }) => {
    const invalidCiphertext = "calorie-response-test";
    const recordsRequest = (url: URL) =>
      isTrpcUrl(url.href, "calories.records");
    await page.route(recordsRequest, (route) =>
      replaceRecordsResult(route, {
        result: { data: { encrypted: invalidCiphertext } },
      }),
    );
    await page.getByRole("button", { name: "前の30日" }).press("Enter");
    const alert = page.getByRole("alert");
    await expect(
      alert.getByText("記録を取得できませんでした。", { exact: true }),
    ).toBeVisible();
    await expect(
      alert.getByText("ページを再読み込みしてください"),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      "復号できませんでした",
    );
    await expect(page.locator("body")).not.toContainText(invalidCiphertext);

    await page.unroute(recordsRequest);
    const recoveredAt = Date.now();
    await alert.getByRole("button", { name: "再試行" }).click();
    await expect(alert).toHaveCount(0);
    await expectCalorieRecordPeriod(page, 1, recoveredAt);
  });

  test("記録の取得の最終失敗より前に別の入力欄へ移った利用者は、失敗の表示後もその欄で入力を続けられる", async ({
    page,
  }) => {
    await page.clock.install();
    // pyfltr: allow-comment — 接続の知らせが届くと全部の取得をやり直し、止めておく応答が入れ替わる。知らせを送らない。
    await page.route("**/api/events", (route) =>
      route.fulfill({ contentType: "text/event-stream", body: ": test\n\n" }),
    );
    let failRecords = false;
    let failedRequests = 0;
    let hold: Promise<void> | undefined;
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.records"),
      async (route) => {
        if (!failRecords) {
          await route.continue();
          return;
        }
        failedRequests++;
        const held = hold;
        hold = undefined;
        if (held) await held;
        await replaceRecordsResult(route, recordsFailure);
      },
    );
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "記録を取得できませんでした。" });
    const typeDuringFailure = async (
      field: Locator,
      typed: string,
      continued: string,
    ) => {
      await expectCalorieRecordPeriod(page, 0, Date.now());
      let release!: () => void;
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const before = failedRequests;
      failRecords = true;
      await page.getByRole("button", { name: "前の30日" }).press("Enter");
      await expect.poll(() => failedRequests).toBe(before + 1);
      await field.click();
      await field.press("ControlOrMeta+a");
      await page.keyboard.type(typed);
      release();
      await advanceClockUntilVisible(page, alert, 1_000);
      expect(failedRequests).toBeGreaterThanOrEqual(before + 2);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(typed);
      await page.keyboard.type(continued);
      await expect(field).toHaveValue(`${typed}${continued}`);
    };

    for (const [selector, typed, continued] of [
      ["#calorie-item-name", "途中", "入力"],
      ["#calorie-record-datetime", "2026/01/0", "2 12:00"],
      ["#calorie-record-item", "記録", "途中"],
      ["#calorie-record-quantity", "3", "5"],
    ]) {
      failRecords = false;
      await openCalories(page);
      await typeDuringFailure(page.locator(selector), typed, continued);
    }
  });

  test("記録の取得の失敗中は前回取得した記録だと示し、期間ボタンは要求した期間から動き、期間の端で復旧しても有効な期間ボタンで操作を続けられる", async ({
    page,
  }) => {
    await page.clock.install();
    let failRecords = false;
    let failedRequests = 0;
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.records"),
      async (route) => {
        if (!failRecords) {
          await route.continue();
          return;
        }
        failedRequests++;
        await replaceRecordsResult(route, recordsFailure);
      },
    );
    const previous = page.getByRole("button", { name: "前の30日" });
    const next = page.getByRole("button", { name: "次の30日" });
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "記録を取得できませんでした。" });
    const retry = alert.getByRole("button", { name: "再試行" });
    const initialPeriod = await expectCalorieRecordPeriod(page, 0, Date.now());

    failRecords = true;
    await previous.press("Enter");
    await advanceClockUntilVisible(page, alert, 1_000);
    await expect(alert).toContainText(
      `表示中の記録は、前回取得した${initialPeriod}のものです。`,
    );
    await expect(alert).toContainText(
      "取得できなかった期間: 直近30日より1区間前の30日。",
    );
    await expect(page.getByTestId("calorie-record-period")).toHaveText(
      initialPeriod,
    );
    await expect(next).toBeEnabled();
    const failedBeforePrevious = failedRequests;
    await previous.press("Enter");
    await expect(page).toHaveURL(/\/calories\?window=2$/);
    await expect
      .poll(() => failedRequests)
      .toBeGreaterThan(failedBeforePrevious);
    await advanceClockUntilVisible(
      page,
      alert.filter({
        hasText: "取得できなかった期間: 直近30日より2区間前の30日。",
      }),
      1_000,
    );
    await expect(alert).toContainText(
      `表示中の記録は、前回取得した${initialPeriod}のものです。`,
    );

    failRecords = false;
    const nextAt = Date.now();
    await next.press("Enter");
    await expect(page).toHaveURL(/\/calories\?window=1$/);
    await expect(alert).toHaveCount(0);
    await expectCalorieRecordPeriod(page, 1, nextAt);
    await expect(next).toBeFocused();

    const reloadedAt = Date.now();
    await page.reload();
    await expectCalorieRecordPeriod(page, 1, reloadedAt);
    failRecords = true;
    await next.press("Enter");
    await advanceClockUntilVisible(page, retry, 1_000);
    await expect(retry).toBeFocused();
    failRecords = false;
    const recoveredAt = Date.now();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/calories$/);
    await expect(alert).toHaveCount(0);
    await expectCalorieRecordPeriod(page, 0, recoveredAt);
    await expect(next).toBeDisabled();
    await expect(previous).toBeFocused();
  });

  test("品目と記録のCSVを入出力できる", async ({ page }) => {
    const itemName = `CSV_${uniqueTestName("e2e")}`;
    const itemCsv = `\uFEFF品目,kcal,備考\r\n${itemName},50,移行\r\n`;
    const itemResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.importItems",
    );
    await page.getByTestId("calorie-items-import").setInputFiles({
      name: "items.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(itemCsv),
    });
    await itemResponse;
    await expect(page.getByRole("status")).toContainText("品目を1件追加");

    const temporaryName = ` CSV一時_${uniqueTestName("e2e")} `;
    const date = confirmedDay(1).replaceAll("-", "/");
    const recordCsv = `\uFEFF日時,品目,数量,一時項目\r\n2026/09/01 12:00,${itemName},2,\r\n${date} 19:00,${temporaryName},850,1\r\n`;
    await page.getByTestId("calorie-records-import").setInputFiles({
      name: "records.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(recordCsv),
    });
    await expect(page.getByRole("dialog")).toContainText(
      "同じCSVを再度取り込むと記録が重複",
    );
    const recordResponse = waitForSuccessfulMutationResponse(
      page,
      "calories.importRecords",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "取り込む" })
      .click();
    await recordResponse;

    const row = page
      .getByTestId("calorie-record-row")
      .filter({ hasText: temporaryName.trim() });
    await openRecordMenu(row);
    await row.getByRole("menuitem", { name: "編集" }).click();
    const dialog = page.getByRole("dialog", { name: "記録の編集" });
    await expect(dialog.getByLabel("品目", { exact: true })).toHaveValue(
      temporaryName,
    );
    await dialog.getByLabel("kcal", { exact: true }).fill("900");
    const updated = waitForSuccessfulMutationResponse(
      page,
      "calories.updateRecord",
    );
    await dialog
      .getByRole("button", { name: "保存", exact: true })
      .press("Enter");
    await updated;
    await expect(row.getByRole("cell").nth(3)).toHaveText("900");

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "記録をエクスポート" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("カロリー記録.csv");
    const exported = await readFile(await download.path(), "utf8");
    expect(exported).toContain(`${date} 19:00,"${temporaryName}",900,1`);
    expect(exported).toContain(`2026/09/01 12:00,${itemName},2,`);
  });

  test("狭い画面で押したボタンが下端にあっても、CSVの失敗と取り込みの結果を画面内に出す", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.allRecords"),
      (route) => route.abort(),
    );
    const section = page.getByRole("region", { name: "CSV" });
    const moveToBottom = (button: Locator) =>
      button.evaluate((element) => element.scrollIntoView({ block: "end" }));

    const exportButton = section.getByRole("button", {
      name: "記録をエクスポート",
    });
    await moveToBottom(exportButton);
    await exportButton.press("Enter");
    await expect(section.getByText(/^通信に失敗しました/)).toBeInViewport({
      ratio: 1,
    });
    await expect(exportButton).toBeFocused();

    const itemsImport = page.getByTestId("calorie-items-import");
    await page.keyboard.press("Tab");
    await expect(itemsImport).toBeFocused();
    await expect(itemsImport.locator("..")).toHaveCSS("outline-style", "solid");
    const chooseItems = async (csv: string) => {
      await moveToBottom(itemsImport.locator(".."));
      await itemsImport.setInputFiles({
        name: "items.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csv),
      });
    };
    await chooseItems("名称,kcal,備考\r\n食品,1,\r\n");
    await expect(section.getByText(/^CSVヘッダーは/)).toBeInViewport({
      ratio: 1,
    });
    await chooseItems(`品目,kcal,備考\r\nCSV_${uniqueTestName("e2e")},50,\r\n`);
    await expect(
      section.getByRole("status").filter({ hasText: "品目を1件追加" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("toast-error")).toHaveCount(0);
  });

  test("記録の取得を待つ間に別の欄や画面へ移ると、画面を動かさずに共通の通知で失敗を伝える", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    let failRequest = () => {};
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.allRecords"),
      async (route) => {
        await new Promise<void>((resolve) => (failRequest = resolve));
        await route.abort();
      },
    );
    const startExport = async () => {
      const request = page.waitForRequest((candidate) =>
        isTrpcUrl(candidate.url(), "calories.allRecords"),
      );
      await page.getByRole("button", { name: "記録をエクスポート" }).click();
      await request;
    };
    const toast = page.getByTestId("toast-error");

    await startExport();
    const goal = page.getByLabel("1日目標");
    await goal.click();
    failRequest();
    await expect(toast).toContainText("記録のエクスポート: 通信に失敗しました");
    await expect(goal).toBeInViewport({ ratio: 1 });
    await expect(goal).toBeFocused();
    await toast
      .getByRole("button", { name: "エラー通知を閉じる" })
      .press("Enter");
    await expect(toast).toHaveCount(0);
    await expect(goal).toBeFocused();

    await startExport();
    await page.getByRole("link", { name: "タイマー", exact: true }).click();
    await expect(page).toHaveURL(/\/timers$/);
    failRequest();
    await expect(toast).toBeVisible();
  });

  test("低い画面で通知が重なっても、画面の外へ出ずに全部を読める", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await page.route(
      (url) =>
        isTrpcUrl(url.href, "users.updatePreferences") ||
        isTrpcUrl(url.href, "calories.createItem"),
      (route) => route.abort(),
    );
    const goal = page.getByLabel("1日目標");
    await goal.fill("1700");
    await goal.press("Enter");
    const toast = page.getByTestId("toast-error");
    await expect(toast).toHaveCount(1);
    await page.locator("#calorie-item-name").fill("通信断の品目");
    await page.locator("#calorie-item-kcal").fill("100");
    await page.locator("#calorie-item-kcal").press("Enter");
    await expect(toast).toHaveCount(2);
    for (const item of await toast.all()) {
      await item.evaluate((element) => {
        element.scrollIntoView({ block: "start" });
      });
      const box = await requireBoundingBox(item);
      expect(box.y).toBeGreaterThanOrEqual(0);
    }
  });

  test("記録追加と目標値変更が別ブラウザへ同期される", async ({ browser }) => {
    const contextA = await createContext(browser);
    const contextB = await createContext(browser);
    try {
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();
      await Promise.all([openCalories(pageA), openCalories(pageB)]);
      const itemName = `同期_${uniqueTestName("e2e")}`;
      await addItem(pageA, itemName);
      await expect(
        pageB.getByTestId("calorie-item-row").filter({ hasText: itemName }),
      ).toBeVisible({ timeout: 15_000 });

      await pageA.locator("#calorie-record-item").fill(itemName);
      const recordResponse = waitForSuccessfulMutationResponse(
        pageA,
        "calories.createRecord",
      );
      await pageA
        .locator("#calorie-record-item")
        .locator("xpath=ancestor::form")
        .getByRole("button", { name: "記録を追加", exact: true })
        .click();
      await recordResponse;
      await expect(
        pageB.getByTestId("calorie-record-row").filter({ hasText: itemName }),
      ).toBeVisible({ timeout: 15_000 });

      const goal = String(1700 + (Date.now() % 100));
      await pageA.locator("#calorie-goal").fill(goal);
      const goalResponse = waitForSuccessfulMutationResponse(
        pageA,
        "users.updatePreferences",
      );
      await pageA
        .locator("#calorie-goal")
        .locator("..")
        .getByRole("button", { name: "保存" })
        .click();
      await goalResponse;
      await expect(pageB.locator("#calorie-goal")).toHaveValue(goal, {
        timeout: 15_000,
      });
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});

for (const width of [390, 320]) {
  test(`品目名の入力で記録の一覧が縮んでも、入力中の欄が動かない（幅${width}）`, async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const { context, page } = await openCaloriesAsNewUser(browser, {
      viewport: { width, height: 844 },
    });
    try {
      await addItem(page, "ごはん", "120");
      await bulkCreate(page, "ごはん", 25, 1);
      const name = page.locator("#calorie-item-name");
      const top = async () => Math.round((await requireBoundingBox(name)).y);
      const expectTop = (expected: number) =>
        expect
          .poll(async () => Math.abs((await top()) - expected))
          .toBeLessThanOrEqual(1);
      const rows = page.getByTestId("calorie-record-row");
      await expect(rows).toHaveCount(25);
      await name.click();
      const before = await top();
      await page.keyboard.type("卵");
      await expect(rows).toHaveCount(0);
      await expectTop(before);
      await page
        .getByRole("region", { name: "品目", exact: true })
        .getByRole("button", { name: "検索を解除" })
        .click();
      await expect(rows).toHaveCount(25);
      await expectTop(before);

      await name.fill("卵");
      await openCalories(page);
      await expect(rows).toHaveCount(25);
      const restore = restoreDraftButton(page);
      await restore.scrollIntoViewIfNeeded();
      const offered = await top();
      await restore.click();
      await expect(rows).toHaveCount(0);
      await expectTop(offered);
    } finally {
      await context.close();
    }
  });
}

test("SSEが再接続しても、1日目標の入力と集計が消えない", async ({
  browser,
}) => {
  const { context, page } = await openCaloriesAsNewUser(browser);
  try {
    await page.addInitScript(() => {
      const Original = window.EventSource;
      class PatchedEventSource extends Original {
        constructor(url: string | URL, init?: EventSourceInit) {
          super(url, init);
          (
            window as Window & { acceptanceSource?: EventSource }
          ).acceptanceSource = this;
        }
      }
      window.EventSource = PatchedEventSource as typeof EventSource;
    });
    await openCalories(page);

    const goal = page.locator("#calorie-goal");
    await expect(page.getByTestId("calorie-summary-1")).toBeVisible();
    await goal.fill("1850");

    let releaseSummary!: () => void;
    const summaryGate = new Promise<void>((resolve) => {
      releaseSummary = resolve;
    });
    let summaryRequested!: () => void;
    const summaryRequestedPromise = new Promise<void>((resolve) => {
      summaryRequested = resolve;
    });
    await page.route("**/api/trpc/**", async (route) => {
      if (isTrpcUrl(route.request().url(), "calories.summary")) {
        summaryRequested();
        await summaryGate;
      }
      await route.continue();
    });

    await page.evaluate(() => {
      const source = (window as Window & { acceptanceSource?: EventSource })
        .acceptanceSource;
      if (!source) throw new Error("SSEの実接続を取得できません");
      source.dispatchEvent(
        new MessageEvent("connected", { data: String(Date.now()) }),
      );
    });
    await summaryRequestedPromise;
    await expect(page.getByTestId("calorie-summary-1")).toBeVisible();
    await expect(goal).toHaveValue("1850");

    releaseSummary();
    await expect(page.getByTestId("calorie-summary-1")).toBeVisible();
    await expect(goal).toHaveValue("1850");
  } finally {
    await context.close();
  }
});

test("長い一覧の最後の行でメニューを開いてもスクロール位置が変わらず全項目が画面内で押せる", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const { context, page } = await openCaloriesAsNewUser(browser, {
    viewport: { width: 1280, height: 720 },
  });
  try {
    await addItem(page, "ごはん", "120");
    await bulkCreate(page, "ごはん", 25, 1);
    const rows = page.getByTestId("calorie-record-row");
    await expect(rows).toHaveCount(25);

    const scrollArea = page.getByTestId("page-scroll-area");
    const lastButton = rows.last().getByTestId("calorie-record-menu-btn");
    await lastButton.scrollIntoViewIfNeeded();
    const beforeScroll = await scrollArea.evaluate((el) => el.scrollTop);

    await lastButton.click();
    const menu = page.getByTestId("calorie-record-menu");
    await expect(menu).toBeVisible();

    const afterScroll = await scrollArea.evaluate((el) => el.scrollTop);
    expect(Math.abs(afterScroll - beforeScroll)).toBeLessThanOrEqual(1);

    const box = await requireBoundingBox(menu);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);

    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(lastButton).toBeFocused();
  } finally {
    await context.close();
  }
});
