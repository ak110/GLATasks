import {
  uniqueTestName,
  isTrpcUrl,
  addTask,
  createListFromPage,
  cleanupTestLists,
  setupTestLists,
  toggleTaskAndWaitForUpdate,
  waitForSuccessfulMutationResponse,
} from "./helpers/common";
import { test, expect, type Locator } from "@playwright/test";

test.describe("lists", () => {
  test.beforeEach(async ({ page }) => {
    // SSE 接続が常時開いているため networkidle は利用できない。
    // goto + 初回 tRPC レスポンス待ちで hydration + データ取得完了を確保する。
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
  });

  test("リスト追加の失敗後に再送し、応答待ちのクリックとEnterは重複させない", async ({
    page,
    browser,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const name = uniqueTestName("再送");
    const field = page.getByPlaceholder("新しいリスト");
    const add = page.locator('aside button[type="submit"]');
    const match = (url: URL) => isTrpcUrl(url.href, "lists.create");
    await page.route(match, (r) => r.abort(), { times: 1 });
    await field.fill(name);
    await add.click();
    await expect(page.getByTestId("toast-error")).toBeVisible();
    await expect(field).toHaveValue(name);
    await add.click({ trial: true, timeout: 2000 });
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let sends = 0;
    await page.route(match, async (route) => {
      sends++;
      await gate;
      await route.continue();
    });
    try {
      await Promise.all([
        page.waitForRequest((r) => match(new URL(r.url()))),
        field.press("Enter"),
      ]);
      await expect(add).toBeDisabled();
      await add.dispatchEvent("click");
      await field.press("Enter");
    } finally {
      release();
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(field).toHaveValue("");
    try {
      await page.reload();
      await expect(
        page.getByTestId("list-item").filter({ hasText: name }),
      ).toHaveCount(1);
      expect(sends).toBe(1);
    } finally {
      await cleanupTestLists(browser, [name]);
    }
  });
  async function deleteListFromMenu(
    page: import("@playwright/test").Page,
    listName: string,
  ) {
    const listRow = page
      .locator('[data-testid="list-item"]')
      .filter({ hasText: listName });
    await listRow.locator('[data-testid="list-menu-btn"]').click();
    await page.click('[data-testid="list-delete-btn"]');
    await page
      .locator('[role="dialog"] button:has-text("削除")')
      .last()
      .click();
  }

  test("編集でTabが循環し、書きかけのままEscapeで閉じてフォーカスが戻る", async ({
    page,
    browser,
  }) => {
    const listName = uniqueTestName("フォーカス確認");
    const taskTitle = uniqueTestName("フォーカス対象");
    await setupTestLists(browser, [listName]);
    try {
      await Promise.all([
        waitForSuccessfulMutationResponse(page, "lists.list"),
        page.reload(),
      ]);
      await page
        .getByTestId("list-select-btn")
        .filter({ hasText: listName })
        .click();
      const task = await addTask(page, taskTitle);
      const opener = task.getByTestId("task-edit-btn");
      await opener.click();
      const editor = page.getByRole("dialog", { name: "タスクの編集" });
      await expect(editor).toBeVisible();

      async function cycleFocus(dialog: Locator) {
        const steps =
          2 *
          ((await dialog
            .locator('button, input, textarea, select, a[href], [tabindex="0"]')
            .count()) +
            1);
        for (const key of ["Tab", "Shift+Tab"]) {
          for (let step = 0; step < steps; step++) {
            await page.keyboard.press(key);
            await expect
              .poll(() =>
                dialog.evaluate((element) =>
                  element.contains(document.activeElement),
                ),
              )
              .toBe(true);
          }
        }
      }

      await cycleFocus(editor);
      await editor.getByLabel("内容").fill(`${taskTitle}変更`);
      await page.keyboard.press("Escape");
      await expect(editor).not.toBeVisible();
      await expect(opener).toBeFocused();
    } finally {
      await cleanupTestLists(browser, [listName]);
    }
  });

  test("既存リストより名前が先行する新規リストのIDとタイトルが自動選択される", async ({
    page,
    browser,
  }) => {
    const stamp = uniqueTestName("自動選択");
    const existingName = `zz_${stamp}`;
    const createdName = `aa_${stamp}`;
    await setupTestLists(browser, [existingName]);
    try {
      await Promise.all([
        waitForSuccessfulMutationResponse(page, "lists.list"),
        page.reload(),
      ]);
      await page
        .getByTestId("list-select-btn")
        .filter({ hasText: existingName })
        .click();
      await createListFromPage(page, createdName, false);
      await expect(
        page.getByRole("heading", { name: createdName, exact: true }),
      ).toBeVisible();
      const titles = await page
        .getByTestId("list-select-btn")
        .allTextContents();
      const createdIndex = titles.findIndex((title) =>
        title.includes(createdName),
      );
      const existingIndex = titles.findIndex((title) =>
        title.includes(existingName),
      );
      expect(createdIndex).toBeGreaterThanOrEqual(0);
      expect(existingIndex).toBeGreaterThan(createdIndex);

      const task = await addTask(page, uniqueTestName("新規リスト所属"));
      await task.getByTestId("task-edit-btn").click();
      const editor = page.getByRole("dialog", { name: "タスクの編集" });
      const listSelect = editor.getByLabel("リスト", { exact: true });
      const createdId = await listSelect
        .locator("option")
        .filter({ hasText: createdName })
        .getAttribute("value");
      expect(createdId).toMatch(/^[1-9]\d*$/);
      expect(new URL(page.url()).hash).toBe(`#${createdId}`);
      await expect(listSelect).toHaveValue(createdId!);
      await page.keyboard.press("Escape");
      await expect(editor).not.toBeVisible();
    } finally {
      await cleanupTestLists(browser, [existingName, createdName]);
    }
  });

  test("リストを追加するとサイドバーに表示される", async ({ page }) => {
    const listName = `テストリスト_${uniqueTestName("e2e")}`;
    await createListFromPage(page, listName, false);
    await expect(
      page.locator(`[data-testid="list-select-btn"]:has-text("${listName}")`),
    ).toBeVisible({
      timeout: 15000,
    });
    await deleteListFromMenu(page, listName);
  });

  test("リストを選択するとサイドバーで選択状態になる", async ({ page }) => {
    const listName = `選択テスト_${uniqueTestName("e2e")}`;
    await createListFromPage(page, listName, false);
    await page
      .locator(`[data-testid="list-select-btn"]:has-text("${listName}")`)
      .waitFor({ timeout: 15000 });
    await page.click(`[data-testid="list-select-btn"]:has-text("${listName}")`);
    await expect(page.locator('[data-testid="task-add-form"]')).toBeVisible({
      timeout: 15000,
    });
    await deleteListFromMenu(page, listName);
  });

  test("⋮ メニューから名前変更できる", async ({ page }) => {
    const originalName = `名変テスト_${uniqueTestName("e2e")}`;
    const newName = `名変後_${uniqueTestName("e2e")}`;

    await createListFromPage(page, originalName, false);
    await expect(
      page.locator(
        `[data-testid="list-select-btn"]:has-text("${originalName}")`,
      ),
    ).toBeVisible({ timeout: 15000 });

    const listRow = page
      .locator('[data-testid="list-item"]')
      .filter({ hasText: originalName });
    const menuButton = listRow.getByTestId("list-menu-btn");
    await page.mouse.move(0, 0);
    await expect(menuButton).toHaveCSS("opacity", "1");
    await listRow.getByTestId("list-select-btn").press("Tab");
    await expect(menuButton).toBeFocused();
    await menuButton.click();
    await page.click('button:has-text("名前変更")');
    const dialogInput = page.locator('[role="dialog"] input[type="text"]');
    await dialogInput.fill(newName);
    await page.click('[role="dialog"] button:has-text("保存")');

    await expect(
      page.locator(`[data-testid="list-select-btn"]:has-text("${newName}")`),
    ).toBeVisible({ timeout: 15000 });

    await deleteListFromMenu(page, newName);
  });

  for (const width of [390, 1280]) {
    test(`⋮ メニューから削除できる（幅${width}）`, async ({ page }) => {
      const listName = `削除テスト_${uniqueTestName("e2e")}`;

      await createListFromPage(page, listName);
      await page.setViewportSize({ width, height: 800 });
      const back = page.getByRole("button", { name: "リスト一覧に戻る" });
      if (width === 390) await back.press("Enter");

      const listRow = page
        .locator('[data-testid="list-item"]')
        .filter({ hasText: listName });
      const menu = listRow.getByTestId("list-menu-btn");
      const dialog = page.getByRole("dialog", { name: "リストの削除" });
      await menu.press("Enter");
      await page.keyboard.press("End");
      await expect(page.getByTestId("list-delete-btn")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toBeFocused();

      await menu.press("Enter");
      await page.keyboard.press("End");
      await expect(page.getByTestId("list-delete-btn")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        dialog.getByRole("button", { name: "キャンセル" }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "削除" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(listRow).toHaveCount(0);
      const remaining = page.getByTestId("list-select-btn");
      const target = (await back.isVisible())
        ? back
        : (await remaining.count())
          ? remaining.first()
          : page.getByLabel("新しいリスト");
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
    });

    test(`非選択リストを削除しても選択中のリストから操作を続けられる（幅${width}）`, async ({
      page,
      browser,
    }) => {
      const removed = uniqueTestName("削除元");
      const kept = uniqueTestName("選択中");
      try {
        await createListFromPage(page, removed);
        await createListFromPage(page, kept);
        await page.setViewportSize({ width, height: 800 });
        if (width === 390)
          await page
            .getByRole("button", { name: "リスト一覧に戻る" })
            .press("Enter");
        const row = page.getByTestId("list-item").filter({ hasText: removed });
        await row.getByTestId("list-menu-btn").press("Enter");
        await page.getByTestId("list-delete-btn").press("Enter");
        await page
          .getByRole("dialog", { name: "リストの削除" })
          .getByRole("button", { name: "削除" })
          .press("Enter");
        await expect(row).toHaveCount(0);
        const selected = page
          .getByTestId("list-select-btn")
          .filter({ hasText: kept });
        await expect(selected).toBeFocused();
        await expect(selected).toBeInViewport();
      } finally {
        await cleanupTestLists(browser, [removed, kept]);
      }
    });
  }

  test("選択中のリストを削除すると、残ったリストが開く", async ({
    page,
    browser,
  }) => {
    const kept = uniqueTestName("残すリスト");
    const removed = uniqueTestName("選択中の削除");
    const remaining = [removed, kept];
    try {
      await createListFromPage(page, kept);
      await createListFromPage(page, removed);
      const removedUrl = page.url();
      await deleteListFromMenu(page, removed);
      await expect(
        page.getByTestId("list-item").filter({ hasText: removed }),
      ).toHaveCount(0);
      remaining.shift();
      await expect(page).not.toHaveURL(removedUrl);
      await expect(page).toHaveURL(/#\d+$/);
      await expect(page.getByTestId("task-add-form")).toBeVisible();
    } finally {
      await cleanupTestLists(browser, remaining);
    }
  });

  test("削除の確認中に別の端末でリストが消えても、確認の文にリスト名を残す", async ({
    page,
    browser,
  }) => {
    const listName = `削除の確認_${uniqueTestName("e2e")}`;
    await createListFromPage(page, listName);
    const row = page.getByTestId("list-item").filter({ hasText: listName });
    let removed = false;
    try {
      await row.getByTestId("list-menu-btn").click();
      await page.getByTestId("list-delete-btn").click();
      const dialog = page.getByRole("dialog", { name: "リストの削除" });
      await expect(dialog).toContainText(`「${listName}」と全てのタスク`);
      await cleanupTestLists(browser, [listName]);
      removed = true;
      await expect(row).toHaveCount(0, { timeout: 15000 });
      await expect(dialog).toContainText(`「${listName}」と全てのタスク`);
    } finally {
      if (!removed) await cleanupTestLists(browser, [listName]);
    }
  });

  test("リスト統合後もタスクを追加して完了できる", async ({
    page,
    browser,
  }) => {
    const stamp = uniqueTestName("e2e");
    const mixed = `混在_${stamp}`;
    const sourceNames = [mixed, `アーカイブ済みのみ_${stamp}`];
    const targetListName = `統合先_${stamp}`;
    const sourceTaskTitle = `統合元タスク_${stamp}`;
    const targetTaskTitle = `統合先タスク_${stamp}`;
    const addedTaskTitle = `統合後タスク_${stamp}`;
    const names = [...sourceNames, targetListName];
    await setupTestLists(browser, names);

    try {
      await Promise.all([
        page.reload(),
        page.waitForResponse((response) =>
          response.url().includes("/api/trpc"),
        ),
      ]);
      const targetList = page
        .getByTestId("list-item")
        .filter({ hasText: targetListName });

      await targetList.getByTestId("list-select-btn").click();
      await addTask(page, targetTaskTitle);

      for (const name of sourceNames) {
        const sourceList = page
          .getByTestId("list-item")
          .filter({ hasText: name });
        await sourceList.getByTestId("list-select-btn").click();
        const archived = await addTask(page, `過去のタスク_${name}`);
        const checkbox = archived.getByRole("checkbox");
        await toggleTaskAndWaitForUpdate(page, checkbox);
        await toggleTaskAndWaitForUpdate(page, checkbox);
        await Promise.all([
          waitForSuccessfulMutationResponse(page, "lists.clear"),
          page.getByTitle("完了済みタスクを非表示にする").click(),
        ]);
        await expect(archived).toHaveCount(0);
        if (name === mixed) await addTask(page, sourceTaskTitle);
        await targetList.getByTestId("list-select-btn").click();
        await sourceList.getByTestId("list-menu-btn").click();
        await page.getByRole("menuitem", { name: "他のリストに統合" }).click();
        const mergeDialog = page.getByRole("dialog", { name: "リストの統合" });
        await expect(mergeDialog).toContainText(`「${name}」`);
        await expect(mergeDialog).toContainText(
          /すべてのタスク.*アーカイブ済みを含む.*移動/,
        );
        await expect(mergeDialog).not.toContainText(/\d+件のタスク/);
        await mergeDialog.getByLabel("統合先リスト").selectOption({
          label: targetListName,
        });
        await Promise.all([
          waitForSuccessfulMutationResponse(page, "lists.merge"),
          mergeDialog.getByRole("button", { name: "統合" }).click(),
        ]);
        await expect(sourceList).toHaveCount(0, { timeout: 15000 });
        await expect(targetList.getByTestId("list-select-btn")).toBeFocused();
      }
      await expect(
        page.getByTestId("task-item").filter({ hasText: sourceTaskTitle }),
      ).toBeVisible({ timeout: 15000 });
      await expect(
        page.getByTestId("task-item").filter({ hasText: targetTaskTitle }),
      ).toBeVisible({ timeout: 15000 });

      const addedTask = await addTask(page, addedTaskTitle);
      const checkbox = addedTask.locator('input[type="checkbox"]');
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await expect(addedTask.getByTestId("task-text")).toHaveClass(
        /line-through/,
      );
      await page.getByLabel("表示範囲").selectOption("archived");
      for (const name of sourceNames) {
        await expect(
          page
            .getByTestId("task-item")
            .filter({ hasText: `過去のタスク_${name}` }),
        ).toHaveAttribute("data-status", "archived");
      }
    } finally {
      await cleanupTestLists(browser, names);
    }
  });

  test("タスク画面の3つのメニューでEscapeを押すと開いたボタンへフォーカスが戻る", async ({
    page,
    browser,
  }) => {
    const listName = `メニューEsc_${uniqueTestName("e2e")}`;
    const taskTitle = `コピー対象_${uniqueTestName("e2e")}`;
    await setupTestLists(browser, [listName]);
    try {
      await Promise.all([
        page.reload(),
        page.waitForResponse((response) =>
          response.url().includes("/api/trpc"),
        ),
      ]);
      const listRow = page
        .getByTestId("list-item")
        .filter({ hasText: listName });
      await listRow.getByTestId("list-select-btn").click();
      const taskRow = await addTask(page, taskTitle);

      const triggers = [
        listRow.getByTestId("list-menu-btn"),
        taskRow.getByTestId("task-copy-btn"),
        page.getByTestId("account-menu-toggle"),
      ];
      for (const trigger of triggers) {
        await trigger.focus();
        await trigger.press("Enter");
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();

        await trigger.press("Enter");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
      }
    } finally {
      await cleanupTestLists(browser, [listName]);
    }
  });
});
