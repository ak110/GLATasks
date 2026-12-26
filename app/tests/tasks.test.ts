import { expectButtonContrast } from "./helpers/empty-state-contrast";
import {
  addTask,
  COPY_FAILED_TEXT,
  failClipboardWrite,
  isTrpcUrl,
  uniqueTestName,
  cleanupTestList,
  setupTestList,
  toggleTaskAndWaitForUpdate,
  waitForSuccessfulMutationResponse,
  waitForPersistedTask,
} from "./helpers/common";
import { test, expect } from "@playwright/test";
import { createConnection } from "mysql2/promise";

const LIST_NAME = `タスクテスト_${uniqueTestName("e2e")}`;

test.describe("tasks", () => {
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
    await page.click(
      `[data-testid="list-select-btn"]:has-text("${LIST_NAME}")`,
    );
    await page
      .locator('[data-testid="task-add-form"]')
      .waitFor({ timeout: 15000 });
  });

  test("タスクを追加すると一覧に表示される", async ({ page }) => {
    const taskTitle = `タスク_${uniqueTestName("e2e")}`;
    const form = page.getByTestId("task-add-form");
    const input = form.locator("textarea");
    const submit = form.locator('button[type="submit"]');
    await expect(submit).toBeHidden();
    const rows = page.getByTestId("task-item");
    const count = await rows.count();
    await input.focus();
    await expectButtonContrast(submit);
    await expect(input).toBeFocused();
    await submit.click();
    await expect(rows).toHaveCount(count);
    await input.fill(taskTitle);
    await expectButtonContrast(submit);
    await submit.click();
    const task = rows.filter({ hasText: taskTitle });
    await expect(task).toBeVisible({ timeout: 15000 });
    await waitForPersistedTask(task);
    await expect(rows).toHaveCount(count + 1);
  });

  test("タスク追加後は入力欄が折りたたまれる", async ({ page }) => {
    const taskTitle = `折りたたみ_${uniqueTestName("e2e")}`;
    const form = page.locator('[data-testid="task-add-form"]');
    const submitBtn = form.locator('button[type="submit"]');
    await page.fill('textarea[placeholder*="タスクを追加"]', taskTitle);
    await expect(submitBtn).toBeVisible();
    await submitBtn.click();
    await expect(
      page.locator('[data-testid="task-item"]').filter({ hasText: taskTitle }),
    ).toBeVisible({ timeout: 15000 });
    await expect(submitBtn).toBeHidden({ timeout: 15000 });
  });

  test("複数行タスクを追加すると title/notes に分割される", async ({
    page,
  }) => {
    const title = `マルチライン_${uniqueTestName("e2e")}`;
    const notes = "これはメモです";
    await page.fill(
      'textarea[placeholder*="タスクを追加"]',
      `${title}\n${notes}`,
    );
    await page.click('[data-testid="task-add-form"] button[type="submit"]');
    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    await expect(taskRow).toBeVisible({ timeout: 15000 });
    await expect(taskRow.locator(`p:has-text("${notes}")`)).toBeVisible({
      timeout: 15000,
    });
  });

  test("チェックボックスをオンにすると打ち消し線が表示される", async ({
    page,
  }) => {
    const taskTitle = `チェックテスト_${uniqueTestName("e2e")}`;
    await page.fill('textarea[placeholder*="タスクを追加"]', taskTitle);
    await page.click('[data-testid="task-add-form"] button[type="submit"]');
    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: taskTitle });
    await taskRow.waitFor({ timeout: 15000 });
    await waitForPersistedTask(taskRow);
    const checkbox = taskRow.locator('input[type="checkbox"]');
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(
      taskRow.locator('[data-testid="task-text"].line-through'),
    ).toBeVisible({
      timeout: 15000,
    });
  });

  test("チェックボックスをオフにすると打ち消し線が消える", async ({ page }) => {
    const taskTitle = `アンチェックテスト_${uniqueTestName("e2e")}`;
    await page.fill('textarea[placeholder*="タスクを追加"]', taskTitle);
    await page.click('[data-testid="task-add-form"] button[type="submit"]');
    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: taskTitle });
    await taskRow.waitFor({ timeout: 15000 });
    await waitForPersistedTask(taskRow);
    const checkbox = taskRow.locator('input[type="checkbox"]');
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(
      taskRow.locator('[data-testid="task-text"].line-through'),
    ).toBeVisible({
      timeout: 15000,
    });
    await waitForPersistedTask(taskRow);
    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(
      taskRow.locator('[data-testid="task-text"].line-through'),
    ).not.toBeVisible({
      timeout: 15000,
    });
  });

  test("非表示にしたタスクを1件だけ完了済みのまま戻す", async ({ page }) => {
    const target = uniqueTestName("復元対象");
    const other = uniqueTestName("非表示のまま");
    for (const title of [target, other]) {
      const row = await addTask(page, title);
      const checkbox = row.getByRole("checkbox");
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await expect(checkbox).toBeChecked();
    }
    await Promise.all([
      waitForSuccessfulMutationResponse(page, "lists.clear"),
      page.getByTitle("完了済みタスクを非表示にする").click(),
    ]);
    const rows = page.getByTestId("task-item");
    const restored = rows.filter({ hasText: target });
    const hidden = rows.filter({ hasText: other });
    await expect(restored).toHaveCount(0);
    await expect(hidden).toHaveCount(0);
    const select = page.locator("header select");
    await select.selectOption("archived");
    await expect(hidden).toBeVisible();
    const restore = page.getByRole("button", {
      name: `完了済みのまま戻す: ${target}`,
      exact: true,
    });
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL が必要です");
    const db = await createConnection(url);
    try {
      await db.execute(
        "UPDATE task SET completed = '2020-01-02 03:04:05' WHERE text = ?",
        [target],
      );
      await page.setViewportSize({ width: 320, height: 720 });
      await restore.focus();
      await expect(restore).toBeFocused();
      await Promise.all([
        waitForSuccessfulMutationResponse(page, "tasks.restore"),
        page.keyboard.press("Enter"),
      ]);
      await expect(restored).toHaveCount(0);
      await expect(hidden).toBeVisible();
      await page.setViewportSize({ width: 1280, height: 720 });
      await select.selectOption("active");
      await expect(restored.getByRole("checkbox")).toBeChecked();
      await expect(hidden).toHaveCount(0);
      await page.reload();
      await expect(restored.getByRole("checkbox")).toBeChecked();
      const [saved] = await db.execute(
        "SELECT status, CAST(completed AS CHAR) AS completed FROM task WHERE text = ?",
        [target],
      );
      expect(saved).toEqual([
        { status: "completed", completed: "2020-01-02 03:04:05" },
      ]);
    } finally {
      await db.end();
    }
  });

  test("チェックボックスはアーカイブ状態と未知状態からも操作できる", async ({
    page,
  }) => {
    const taskTitle = `旧状態テスト_${uniqueTestName("e2e")}`;
    await page.fill('textarea[placeholder*="タスクを追加"]', taskTitle);
    await page.click('[data-testid="task-add-form"] button[type="submit"]');
    const taskRow = page
      .getByTestId("task-item")
      .filter({ hasText: taskTitle });
    await waitForPersistedTask(taskRow);
    const taskId = Number(await taskRow.getAttribute("data-reorder-id"));
    expect(taskId).toBeGreaterThan(0);

    const db = await createConnection(
      process.env.DATABASE_URL ??
        (() => {
          throw new Error("DATABASE_URL が必要です");
        })(),
    );
    try {
      await db.execute("UPDATE task SET status = ? WHERE id = ?", [
        "archived",
        taskId,
      ]);
      await page.reload();
      await page
        .getByTestId("list-select-btn")
        .filter({ hasText: LIST_NAME })
        .click();
      await page.locator("header select").selectOption("archived");
      const archivedRow = page
        .getByTestId("task-item")
        .filter({ hasText: taskTitle });
      await expect(archivedRow).toBeVisible();
      const archivedUpdate = waitForSuccessfulMutationResponse(
        page,
        "tasks.update",
      );
      await archivedRow
        .locator('input[type="checkbox"]')
        .dispatchEvent("click");
      await archivedUpdate;
      await expect(archivedRow).toHaveCount(0);
      await page.locator("header select").selectOption("all");
      await expect(
        page
          .getByTestId("task-item")
          .filter({ hasText: taskTitle })
          .locator('input[type="checkbox"]'),
      ).toBeChecked();

      await db.execute("UPDATE task SET status = ? WHERE id = ?", [
        "unknown",
        taskId,
      ]);
      await page.reload();
      await page
        .getByTestId("list-select-btn")
        .filter({ hasText: LIST_NAME })
        .click();
      await page.locator("header select").selectOption("all");
      const unknownRow = page
        .getByTestId("task-item")
        .filter({ hasText: taskTitle });
      await expect(unknownRow).toBeVisible();
      const checkbox = unknownRow.locator('input[type="checkbox"]');
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await expect(checkbox).toHaveJSProperty("indeterminate", true);
      await expect(checkbox).not.toBeChecked();
    } finally {
      await db.end();
    }
  });

  test("チェックボックスが実行中を経由して循環し、完了済み非表示の対象外になる", async ({
    page,
  }) => {
    const taskTitle = `実行中テスト_${uniqueTestName("e2e")}`;
    await page.fill('textarea[placeholder*="タスクを追加"]', taskTitle);
    await page.click('[data-testid="task-add-form"] button[type="submit"]');
    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: taskTitle });
    await taskRow.waitFor({ timeout: 15000 });
    const checkbox = taskRow.locator('input[type="checkbox"]');

    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(checkbox).toHaveJSProperty("indeterminate", true);
    await expect(checkbox).not.toBeChecked();
    await expect(taskRow.locator('[data-testid="task-text"]')).not.toHaveClass(
      /line-through/,
    );

    await Promise.all([
      page.getByTitle("完了済みタスクを非表示にする").click(),
      page.waitForResponse((response) =>
        isTrpcUrl(response.url(), "lists.clear"),
      ),
    ]);
    await expect(taskRow).toBeVisible();

    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(checkbox).toBeChecked();
    await expect(taskRow.locator('[data-testid="task-text"]')).toHaveClass(
      /line-through/,
    );

    await toggleTaskAndWaitForUpdate(page, checkbox);
    await expect(checkbox).not.toBeChecked();
    await expect(checkbox).toHaveJSProperty("indeterminate", false);
    await expect(taskRow.locator('[data-testid="task-text"]')).not.toHaveClass(
      /line-through/,
    );
  });

  test("コピーメニューでタイトルのみをコピーできる", async ({ page }) => {
    const title = `コピーテスト_${uniqueTestName("e2e")}`;
    const notes = "ノート部分";
    await page.fill(
      'textarea[placeholder*="タスクを追加"]',
      `${title}\n${notes}`,
    );
    await page.click('[data-testid="task-add-form"] button[type="submit"]');

    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    await taskRow.waitFor({ timeout: 15000 });

    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);

    await taskRow
      .locator('[data-testid="task-copy-btn"]')
      .dispatchEvent("click");
    await taskRow
      .locator('[data-testid="task-copy-menu"]')
      .waitFor({ timeout: 15000 });
    await taskRow
      .locator('[data-testid="task-copy-title"]')
      .dispatchEvent("click");

    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(title);

    await failClipboardWrite(page);
    await page.setViewportSize({ width: 393, height: 851 });
    const toast = page.getByTestId("toast-error");
    for (let attempt = 0; attempt < 3; attempt++) {
      await taskRow.getByTestId("task-copy-btn").click();
      await taskRow.getByTestId("task-copy-title").click();
      await expect(toast).toHaveCount(1);
      await expect(toast).toContainText(COPY_FAILED_TEXT);
      await expect(taskRow.getByTestId("task-copy-menu")).toHaveCount(0);
    }
    await page.route("**/api/trpc/**", (route) =>
      isTrpcUrl(route.request().url(), "tasks.update")
        ? route.fulfill({ status: 500, body: "{}" })
        : route.continue(),
    );
    await taskRow.getByRole("checkbox").click();
    await expect(toast).toHaveCount(2);
  });

  test("コピーメニューで全体をコピーするとタイトルとボディが空行で区切られる", async ({
    page,
  }) => {
    const title = `全体コピー_${uniqueTestName("e2e")}`;
    const notes = "ノート部分";
    await page.fill(
      'textarea[placeholder*="タスクを追加"]',
      `${title}\n${notes}`,
    );
    await page.click('[data-testid="task-add-form"] button[type="submit"]');

    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    await taskRow.waitFor({ timeout: 15000 });

    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);

    await taskRow
      .locator('[data-testid="task-copy-btn"]')
      .dispatchEvent("click");
    await taskRow
      .locator('[data-testid="task-copy-menu"]')
      .waitFor({ timeout: 15000 });
    await taskRow
      .locator('[data-testid="task-copy-all"]')
      .dispatchEvent("click");

    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(`${title}\n\n${notes}`);
  });

  test("入力途中のタグをタスクの追加と編集で保存する", async ({ page }) => {
    const title = uniqueTestName("入力途中");
    const form = page.getByTestId("task-add-form");
    await form.locator("textarea").fill(title);
    await form.getByTestId("tag-editor-input").fill("  仕事  ");
    await form.locator("button[type=submit]").click();
    const row = page.getByTestId("task-item").filter({ hasText: title });
    await waitForPersistedTask(row);
    await expect(row.getByTestId("task-tags")).toHaveText("仕事");
    await row.getByTestId("task-edit-btn").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("tag-editor-input").fill("急ぎ");
    await dialog.getByTestId("task-edit-save-btn").click();
    await expect(dialog.getByTestId("tag-editor-input")).toHaveValue("");
    await dialog.getByTestId("tag-editor-input").fill("提出");
    await dialog.getByTestId("task-edit-save-close-btn").click();
    await expect(dialog).toHaveCount(0);
    await row.getByTestId("task-edit-btn").click();
    await expect(dialog.getByTestId("tag-editor-current")).toHaveText([
      "仕事",
      "急ぎ",
      "提出",
    ]);
  });
  test("新規タスクにタグを付けると一覧にバッジが表示される", async ({
    page,
  }) => {
    const title = `タグテスト_${uniqueTestName("e2e")}`;
    const tagName = `ラベル_${uniqueTestName("e2e")}`;

    await page.fill('textarea[placeholder*="タスクを追加"]', title);
    await page.locator('[data-testid="task-add-form"] textarea').focus();
    await page
      .locator('[data-testid="task-add-form"] [data-testid="tag-editor-input"]')
      .fill(tagName);
    await page
      .locator('[data-testid="task-add-form"] [data-testid="tag-editor-add"]')
      .click();
    await page.click('[data-testid="task-add-form"] button[type="submit"]');

    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    await taskRow.waitFor({ timeout: 15000 });
    await expect(
      taskRow.locator('[data-testid="task-tags"]').filter({ hasText: tagName }),
    ).toBeVisible({ timeout: 15000 });
  });

  test("編集ダイアログでタグを追加できる", async ({ page }) => {
    const title = `タグ編集_${uniqueTestName("e2e")}`;
    const tagName = `編集タグ_${uniqueTestName("e2e")}`;

    await page.fill('textarea[placeholder*="タスクを追加"]', title);
    await page.click('[data-testid="task-add-form"] button[type="submit"]');

    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: title });
    await taskRow.waitFor({ timeout: 15000 });
    await waitForPersistedTask(taskRow);
    await taskRow
      .locator('[data-testid="task-edit-btn"]')
      .dispatchEvent("click");

    await page
      .locator('[role="dialog"] [data-testid="tag-editor-input"]')
      .fill(tagName);
    await page
      .locator('[role="dialog"] [data-testid="tag-editor-add"]')
      .click();
    const updateResponsePromise = waitForSuccessfulMutationResponse(
      page,
      "tasks.update",
    );
    await page.getByTestId("task-edit-save-btn").click();
    await updateResponsePromise;

    await expect(
      taskRow.locator('[data-testid="task-tags"]').filter({ hasText: tagName }),
    ).toBeVisible({ timeout: 15000 });
  });

  test("編集ダイアログでテキストを変更できる", async ({ page }) => {
    const original = `編集前_${uniqueTestName("e2e")}`;
    const edited = `編集後_${uniqueTestName("e2e")}`;
    await page.fill('textarea[placeholder*="タスクを追加"]', original);
    await page.click('[data-testid="task-add-form"] button[type="submit"]');

    const taskRow = page
      .locator('[data-testid="task-item"]')
      .filter({ hasText: original });
    await taskRow.waitFor({ timeout: 15000 });
    await waitForPersistedTask(taskRow);
    await taskRow
      .locator('[data-testid="task-edit-btn"]')
      .dispatchEvent("click");
    await page.locator("#edit-text").waitFor({ timeout: 15000 });
    await page.locator("#edit-text").fill(edited);
    const updateResponsePromise = waitForSuccessfulMutationResponse(
      page,
      "tasks.update",
    );
    await page.getByTestId("task-edit-save-btn").click();
    await updateResponsePromise;
    await expect(
      page.locator('[data-testid="task-item"]').filter({ hasText: edited }),
    ).toBeVisible({
      timeout: 15000,
    });
  });
});
