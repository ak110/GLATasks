import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  addItem,
  openCalories,
  openCaloriesAsNewUser,
} from "./helpers/calorie-page";
import {
  expectStubbedPageReady,
  openStubbedPage,
} from "./helpers/translate-page";
import {
  addTask,
  cleanupTestLists,
  isTrpcUrl,
  makeContextOptions,
  requireBoundingBox,
  restoreDraftButton,
  setupTestLists,
  uniqueTestName,
  waitForSuccessfulMutationResponse,
} from "./helpers/common";
import { expectGroupsReadable } from "./helpers/grouping";

async function openWhenReady(page: Page, path: string) {
  await Promise.all([
    page.goto(path),
    page.waitForResponse((response) => response.url().includes("/api/trpc")),
  ]);
}

async function selectList(page: Page, name: string) {
  await page.getByTestId("list-select-btn").filter({ hasText: name }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

async function openSchedules(page: Page, list: string) {
  const row = page.getByTestId("list-item").filter({ hasText: list });
  await row.getByTestId("list-menu-btn").click();
  await page.getByTestId("list-schedules-btn").click();
}

const addBody = (page: Page) =>
  page.getByTestId("task-add-form").locator("textarea");

test.describe("タスクの書きかけ", () => {
  const stamp = uniqueTestName("書きかけ");
  const lists = [`${stamp}_A`, `${stamp}_B`];
  test.beforeAll(({ browser }) => setupTestLists(browser, lists));
  test.afterAll(({ browser }) => cleanupTestLists(browser, lists));

  test("追加欄は、リストの切り替え・画面の移動・再読み込みの後も空で始まり、リストごとの書きかけをボタンで戻せる", async ({
    page,
  }) => {
    const form = page.getByTestId("task-add-form");
    await openWhenReady(page, "/");
    await selectList(page, lists[0]);
    await addBody(page).fill("Aの書きかけ");
    await form.getByTestId("tag-editor-input").fill("Aのタグ");
    await form.getByTestId("tag-editor-add").click();
    await form.locator('input[type="file"]').setInputFiles({
      name: "memo.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("a"),
    });

    await selectList(page, lists[1]);
    await expect(addBody(page)).toHaveValue("");
    await addBody(page).fill(`Bのタスク_${stamp}`);
    await expect(form.getByTestId("tag-editor-current")).toHaveCount(0);
    await expect(form.getByTestId("selected-attachments")).toHaveCount(0);
    const created = waitForSuccessfulMutationResponse(page, "tasks.create");
    await form
      .getByRole("button", { name: "タスクを追加", exact: true })
      .click();
    await created;
    const row = page
      .getByTestId("task-item")
      .filter({ hasText: `Bのタスク_${stamp}` });
    await expect(row).toHaveCount(1);
    await expect(row).not.toContainText("Aのタグ");
    await expect(addBody(page)).toHaveValue("");

    await page.getByTestId("header-nav-timers").click();
    await expect(page.locator("h1")).toHaveText("タイマー");
    await page.getByTestId("header-nav-tasks").click();
    await selectList(page, lists[0]);
    await expect(addBody(page)).toHaveValue("");
    await restoreDraftButton(form).click();
    await expect(addBody(page)).toBeFocused();
    await expect(addBody(page)).toHaveValue("Aの書きかけ");
    await expect(form.getByTestId("tag-editor-current")).toContainText(
      "Aのタグ",
    );
    await expect(form.getByTestId("selected-attachments")).toContainText(
      "memo.txt",
    );

    await page.reload();
    await expect(restoreDraftButton(form)).toBeVisible();
    await expect(addBody(page)).toHaveValue("");
    await page.reload();
    await restoreDraftButton(form).click();
    await expect(addBody(page)).toHaveValue("Aの書きかけ");
    await expect(form.getByTestId("draft-missing-files")).toContainText(
      "memo.txt",
    );
    await expectGroupsReadable(page, "付け直す添付ファイルの補足");
    await page.reload();
    await addBody(page).fill("新しい入力");
    await expect(restoreDraftButton(form)).toHaveCount(0);
    await page.reload();
    await restoreDraftButton(form).click();
    await expect(addBody(page)).toHaveValue("新しい入力");
  });

  test("添付名だけを戻した追加も通信断なら欄に残り、再送すると編集から付け直せる", async ({
    page,
    context,
  }) => {
    const title = uniqueTestName("名前だけの添付");
    const form = page.getByTestId("task-add-form");
    const row = page.getByTestId("task-item").filter({ hasText: title });
    const file = {
      name: "pending.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("memo"),
    };
    await openWhenReady(page, "/");
    await selectList(page, lists[0]);
    await addBody(page).fill(title);
    await form.locator('input[type="file"]').setInputFiles(file);
    await page.reload();
    await restoreDraftButton(form).click();
    await context.setOffline(true);
    try {
      await addBody(page).press("Control+Enter");
      await expect(page.getByTestId("toast-error")).toBeVisible();
      await expect(addBody(page)).toHaveValue(title);
      await expect(form.getByTestId("draft-missing-files")).toContainText(
        file.name,
      );
    } finally {
      await context.setOffline(false);
    }
    await page.reload();
    await restoreDraftButton(form).click();
    await addBody(page).press("Control+Enter");
    await expect(row.getByTestId("task-missing-files")).toContainText(
      file.name,
    );
    await row.getByTestId("task-edit-btn").click();
    const editor = page.getByRole("dialog", { name: "タスクの編集" });
    await editor.locator('input[type="file"]').setInputFiles(file);
    await expect(row.getByTestId("task-attachment-icon")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("task-attachment-icon")).toHaveAttribute(
      "title",
      file.name,
    );
    await expect(row.getByTestId("task-missing-files")).toHaveCount(0);
  });

  test("添付付きの追加で本文を元に戻しても再送せず、別タブは送信中に付け直しを促さない", async ({
    page,
    context,
  }) => {
    const title = uniqueTestName("添付の応答待ち");
    const form = page.getByTestId("task-add-form");
    const file = {
      name: "sending.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("memo"),
    };
    const created = Promise.withResolvers<void>();
    const releaseTask = Promise.withResolvers<void>();
    const uploading = Promise.withResolvers<void>();
    const releaseFile = Promise.withResolvers<void>();
    await openWhenReady(page, "/");
    await selectList(page, lists[0]);
    await page.route(
      (url) => isTrpcUrl(url.href, "tasks.create"),
      async (route) => {
        const response = await route.fetch();
        created.resolve();
        await releaseTask.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await page.route(
      (url) => isTrpcUrl(url.href, "attachments.create"),
      async (route) => {
        uploading.resolve();
        await releaseFile.promise;
        await route.continue();
      },
      { times: 1 },
    );
    const other = await context.newPage();
    const row = other.getByTestId("task-item").filter({ hasText: title });
    try {
      await addBody(page).fill(title);
      await form.locator('input[type="file"]').setInputFiles(file);
      await addBody(page).press("Control+Enter");
      await created.promise;
      await addBody(page).fill(title + "変更");
      await addBody(page).fill(title + " ");
      await addBody(page).press("Control+Enter");
      releaseTask.resolve();
      await uploading.promise;
      await expect(addBody(page)).toHaveValue("");
      await openWhenReady(other, page.url());
      await expect(row).toHaveCount(1);
      await expect
        .poll(() =>
          row.evaluate(async (item) => {
            const { held, pending } = await navigator.locks.query();
            return pending?.some(
              (waiter) =>
                waiter.name === `task-attachments:${item.dataset.reorderId}` &&
                held?.some(
                  (owner) =>
                    owner.name === waiter.name &&
                    owner.clientId !== waiter.clientId,
                ),
            );
          }),
        )
        .toBe(true);
      await expect(row.getByTestId("task-missing-files")).toHaveCount(0);
      releaseFile.resolve();
      await expect(row.getByTestId("task-attachment-icon")).toHaveCount(1);
      await expect(row.getByTestId("task-missing-files")).toHaveCount(0);
      await other.reload();
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId("task-attachment-icon")).toHaveCount(1);
      await addBody(page).fill(title);
      await form.locator('input[type="file"]').setInputFiles(file);
      const saved = waitForSuccessfulMutationResponse(
        page,
        "attachments.create",
      );
      await addBody(page).press("Control+Enter");
      await saved;
      await other.reload();
      await expect(row).toHaveCount(2);
      await expect(row.getByTestId("task-attachment-icon")).toHaveCount(2);
    } finally {
      releaseTask.resolve();
      releaseFile.resolve();
      await other.close();
    }
  });

  for (const lostResponse of [false, true]) {
    test(`添付を全部外せばオフラインで追加でき、復旧後は1件だけになる（初回確定=${lostResponse}）`, async ({
      page,
      context,
    }) => {
      const title = uniqueTestName("添付を外す");
      const form = page.getByTestId("task-add-form");
      const row = page.getByTestId("task-item").filter({ hasText: title });
      await openWhenReady(page, "/");
      await selectList(page, lists[0]);
      await addBody(page).fill(title);
      await form.locator('input[type="file"]').setInputFiles({
        name: "remove.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("memo"),
      });
      if (lostResponse) {
        await page.route(
          (url) => isTrpcUrl(url.href, "tasks.create"),
          async (route) => {
            await route.fetch();
            await route.abort();
          },
          { times: 1 },
        );
      } else await context.setOffline(true);
      try {
        await addBody(page).press("Control+Enter");
        await expect(page.getByTestId("toast-error")).toBeVisible();
        if (lostResponse) await context.setOffline(true);
        await form.getByRole("button", { name: "remove.txtを削除" }).click();
        await addBody(page).press("Control+Enter");
        await expect(addBody(page)).toHaveValue("");
        await expect(row.getByTestId("unsent-icon")).toBeVisible();
      } finally {
        await context.setOffline(false);
      }
      await expect(row.getByTestId("unsent-icon")).toHaveCount(0, {
        timeout: 30_000,
      });
      await page.reload();
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId("task-missing-files")).toHaveCount(0);
      await expect(row.getByTestId("task-attachment-icon")).toHaveCount(0);
    });

    test(`添付の途中で再読み込みしても未送信の1件だけを編集から付け直せる（応答喪失=${lostResponse}）`, async ({
      page,
    }) => {
      const title = uniqueTestName("添付の中断");
      const form = page.getByTestId("task-add-form");
      const row = page.getByTestId("task-item").filter({ hasText: title });
      const file = {
        name: lostResponse ? "saved.txt" : "memo.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("a"),
      };
      const other = { ...file, name: "memo.txt", buffer: Buffer.from("b") };
      const submit = async () => {
        await form.locator('input[type="file"]').setInputFiles([file, other]);
        await addBody(page).press("Control+Enter");
      };
      await openWhenReady(page, "/");
      await selectList(page, lists[0]);
      await addBody(page).fill(title);
      if (lostResponse) {
        await page.route(
          (url) => isTrpcUrl(url.href, "tasks.create"),
          async (route) => {
            await route.fetch();
            await route.abort();
          },
          { times: 1 },
        );
        await submit();
        await expect(page.getByTestId("toast-error")).toBeVisible();
        await page.reload();
        await expect(row).toHaveCount(1);
        await restoreDraftButton(form).click();
        await addBody(page).fill(title + "変更");
        await addBody(page).fill(title + " ");
      }

      const interrupted = Promise.withResolvers<void>();
      let sends = 0;
      const upload = (url: URL) => isTrpcUrl(url.href, "attachments.create");
      await page.route(upload, async (route) => {
        sends++;
        if (lostResponse) await route.fetch();
        else if (sends === 1) return route.continue();
        // pyfltr: allow-comment — 応答を返さず、再読み込みでブラウザーに通信を中断させる。
        interrupted.resolve();
      });
      try {
        await submit();
        await interrupted.promise;
        await page.reload();
      } finally {
        await page.unroute(upload);
      }
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId("task-attachment-icon")).toHaveCount(1);
      await expect(restoreDraftButton(form)).toHaveCount(0);
      await expect(addBody(page)).toHaveValue("");
      const missing = row.getByTestId("task-missing-files");
      await expect(missing).toContainText("（memo.txt）");
      await row.getByTestId("task-edit-btn").press("Enter");
      const editor = page.getByRole("dialog", { name: "タスクの編集" });
      await expect(editor.getByTestId("task-missing-files")).toContainText(
        "（memo.txt）",
      );
      await expectGroupsReadable(page, "編集から付け直す添付ファイル");
      const saved = waitForSuccessfulMutationResponse(
        page,
        "attachments.create",
      );
      await editor.locator('input[type="file"]').setInputFiles(other);
      await saved;
      await expect(editor.getByTestId("task-missing-files")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(missing).toHaveCount(0);
      await page.reload();
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId("task-attachment-icon")).toHaveCount(2);
      await expect(missing).toHaveCount(0);
    });
  }

  test("スマートフォンの幅で一覧へ戻って同じリストを開き直すと、空で始まりボタンで戻せる", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const form = page.getByTestId("task-add-form");
    await openWhenReady(page, "/");
    await selectList(page, lists[1]);
    await addBody(page).fill("一覧へ戻る前の入力");
    await page.getByRole("button", { name: "リスト一覧に戻る" }).click();
    await expect(form).toBeHidden();
    await selectList(page, lists[1]);
    await expect(addBody(page)).toHaveValue("");
    await restoreDraftButton(form).click();
    await expect(addBody(page)).toHaveValue("一覧へ戻る前の入力");
  });

  test("編集は確かめずに閉じ、再読み込みの後もボタンで戻せ、別の端末の変更を黙って上書きしない", async ({
    page,
    browser,
  }) => {
    const title = uniqueTestName("編集の対象");
    const editor = page.getByRole("dialog", { name: "タスクの編集" });
    const row = page.getByTestId("task-item").filter({ hasText: title });
    await openWhenReady(page, "/");
    await selectList(page, lists[0]);
    await addTask(page, title);
    await row.getByTestId("task-edit-btn").click();
    await editor.getByLabel("内容").fill(`${title}の書きかけ`);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.reload();
    await row.getByTestId("task-edit-btn").click();
    await expect(editor.getByLabel("内容")).toHaveValue(title);
    await restoreDraftButton(editor).click();
    await expect(editor.getByLabel("内容")).toHaveValue(`${title}の書きかけ`);
    await expect(editor.getByLabel("内容")).toBeFocused();
    await page.keyboard.press("Escape");

    const other = await browser.newContext(makeContextOptions());
    try {
      const otherPage = await other.newPage();
      await openWhenReady(otherPage, "/");
      await selectList(otherPage, lists[0]);
      const otherRow = otherPage
        .getByTestId("task-item")
        .filter({ hasText: title });
      await otherRow.getByTestId("task-edit-btn").click();
      const otherEditor = otherPage.getByRole("dialog", {
        name: "タスクの編集",
      });
      await expect(otherEditor.getByLabel("内容")).toHaveValue(title);
      const longText = "長い本文の行\n".repeat(40);
      await otherEditor
        .getByLabel("内容")
        .fill(`${title}の別端末\n${longText}`);
      const saved = waitForSuccessfulMutationResponse(
        otherPage,
        "tasks.update",
      );
      await otherEditor.getByRole("button", { name: "保存して閉じる" }).click();
      await saved;
    } finally {
      await other.close();
    }

    await expect(row).toContainText(`${title}の別端末`);
    await row.getByTestId("task-edit-btn").click();
    await expect(editor.getByLabel("内容")).toHaveValue(
      new RegExp(`${title}の別端末`),
    );
    await restoreDraftButton(editor).click();
    await expect(editor.getByTestId("draft-choice-draft")).toContainText(
      `${title}の書きかけ`,
    );
    await expect(editor.getByTestId("draft-choice-current")).toContainText(
      `${title}の別端末`,
    );
    await expect(editor.locator("#edit-text")).toBeHidden();
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      for (const name of ["今の内容を使う", "書きかけを使う"])
        await expect(editor.getByRole("button", { name })).toBeInViewport({
          ratio: 1,
        });
      await expect(
        editor.getByText("今の内容", { exact: true }),
      ).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await editor.getByRole("button", { name: "書きかけを使う" }).click();
    await expect(editor.getByLabel("内容")).toBeFocused();
    const saved = waitForSuccessfulMutationResponse(page, "tasks.update");
    await editor.getByRole("button", { name: "保存して閉じる" }).click();
    await saved;
    await expect(editor).toHaveCount(0);
    await expect(row).toContainText(`${title}の書きかけ`);
    await row.getByTestId("task-edit-btn").click();
    await expect(editor.getByLabel("内容")).toHaveValue(`${title}の書きかけ`);
    await expect(restoreDraftButton(editor)).toHaveCount(0);
  });

  test("空の追加欄を開いたまま、一覧の編集を1回押すと開く", async ({
    page,
  }) => {
    const title = uniqueTestName("すぐ開く");
    const form = page.getByTestId("task-add-form");
    const row = page.getByTestId("task-item").filter({ hasText: title });
    await openWhenReady(page, "/");
    await selectList(page, lists[0]);
    await addTask(page, title);
    await addBody(page).click();
    await expect(form.getByTestId("task-add-todo-checkbox")).toBeVisible();
    await row.getByTestId("task-edit-btn").click();
    await expect(
      page.getByRole("dialog", { name: "タスクの編集" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(form.getByTestId("task-add-todo-checkbox")).toHaveCount(0);
    await addBody(page).click();
    await expect(form.getByTestId("task-add-todo-checkbox")).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    await expect(form.getByTestId("task-add-todo-checkbox")).toHaveCount(0);
  });

  test("保存を待つ間も失敗した後も、押したボタンにフォーカスが残り、送り直せる", async ({
    page,
  }) => {
    const title = uniqueTestName("フォーカス");
    await openWhenReady(page, "/");
    await selectList(page, lists[0]);
    await addTask(page, title);

    async function failThenRetry(procedure: string, button: Locator) {
      let respond = () => {};
      const held = new Promise<void>((resolve) => (respond = resolve));
      const matches = (url: URL) => isTrpcUrl(url.toString(), procedure);
      await page.route(matches, async (route) => {
        await held;
        await route.fulfill({ status: 500 });
      });
      await button.click();
      await expect(button).toBeDisabled();
      await expect(button).toBeFocused();
      respond();
      await expect(button).toBeEnabled();
      await expect(button).toBeFocused();
      await page.unroute(matches);
      const saved = waitForSuccessfulMutationResponse(page, procedure);
      await page.keyboard.press("Enter");
      await saved;
    }

    const row = page.getByTestId("task-item").filter({ hasText: title });
    await row.getByTestId("task-edit-btn").click();
    await page.locator("#edit-text").fill(`${title}の変更`);
    await failThenRetry("tasks.update", page.getByTestId("task-edit-save-btn"));
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await openSchedules(page, lists[0]);
    const dialog = page.getByTestId("schedule-dialog");
    await dialog.getByTestId("schedule-add-btn").click();
    await dialog.getByTestId("schedule-title-input").fill(title);
    await failThenRetry(
      "schedules.create",
      dialog.getByTestId("recur-submit-btn"),
    );
    await expect(dialog.getByTestId("schedule-add-btn")).toBeFocused();
    await dialog.getByTestId("schedule-edit-btn").click();
    await expect(dialog.getByTestId("schedule-title-input")).toBeFocused();
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog.getByTestId("schedule-edit-btn")).toBeFocused();
    await dialog.getByTestId("schedule-edit-btn").click();
    await expect(dialog.getByTestId("schedule-title-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("リスト名の変更に失敗しても、入力した名前を残して送り直せる", async ({
    page,
  }) => {
    await openWhenReady(page, "/");
    const row = page.getByTestId("list-item").filter({ hasText: lists[1] });
    await row.getByTestId("list-menu-btn").click();
    await page.getByRole("menuitem", { name: "名前変更" }).click();
    const dialog = page.getByRole("dialog", { name: "リスト名の変更" });
    const isRename = (url: URL) => isTrpcUrl(url.toString(), "lists.rename");
    await page.route(isRename, (route) => route.fulfill({ status: 500 }));
    await dialog.getByLabel("リスト名").fill(`${lists[1]}改`);
    await dialog.getByRole("button", { name: "保存" }).click();
    await expect(dialog.getByRole("button", { name: "保存" })).toBeEnabled();
    await expect(dialog.getByRole("button", { name: "保存" })).toBeFocused();
    await expect(dialog.getByLabel("リスト名")).toHaveValue(`${lists[1]}改`);
    await page.unroute(isRename);
    await dialog.getByLabel("リスト名").fill(lists[1]);
    await dialog.getByRole("button", { name: "保存" }).click();
    await expect(dialog).toHaveCount(0);
  });
});

test("タイマーの追加の書きかけを、再読み込みの後にボタンで戻す", async ({
  page,
}) => {
  await openWhenReady(page, "/timers");
  await page.getByTestId("timer-add-btn").click();
  await page.getByTestId("timer-name-input").fill("書きかけのタイマー");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openWhenReady(page, "/timers");
  await page.getByTestId("timer-add-btn").click();
  await expect(page.getByTestId("timer-name-input")).toHaveValue("");
  await restoreDraftButton(page).click();
  await expect(page.getByTestId("timer-name-input")).toHaveValue(
    "書きかけのタイマー",
  );
});

test("カロリーの追加欄と編集の書きかけを別々に残し、別の利用者には見せない", async ({
  browser,
}: {
  browser: Browser;
}) => {
  const { context, page } = await openCaloriesAsNewUser(browser);
  try {
    const itemName = uniqueTestName("品目");
    await addItem(page, itemName, "120");
    const add = page.locator("#calorie-item-name");
    await add.fill("追加中の品目");
    const row = page
      .getByTestId("calorie-item-row")
      .filter({ hasText: itemName });
    const dialog = page.getByRole("dialog", { name: "品目の編集" });
    const edit = async () => {
      await row.getByTestId("calorie-item-menu-btn").click();
      await row.getByRole("menuitem", { name: "編集" }).click();
    };
    await add.fill("");
    await page.locator("#calorie-item-note").fill("追加中の備考");
    await edit();
    await dialog.getByLabel("備考").fill("編集中の備考");
    await page.keyboard.press("Escape");
    await expect(page.locator("#calorie-item-note")).toHaveValue(
      "追加中の備考",
    );
    await openCalories(page);
    await expect(page.locator("#calorie-item-note")).toHaveValue("");
    await restoreDraftButton(page).click();
    await expect(page.locator("#calorie-item-note")).toHaveValue(
      "追加中の備考",
    );
    await edit();
    await expect(dialog.getByLabel("備考")).toHaveValue("");
    await restoreDraftButton(dialog).click();
    await expect(dialog.getByLabel("備考")).toHaveValue("編集中の備考");

    await context.clearCookies();
    const name = `u${Date.now().toString(36)}`;
    await page.goto("/auth/regist_user");
    await page.getByLabel("ユーザーID", { exact: true }).last().fill(name);
    await page.locator("#password").fill("password-for-e2e");
    await page.locator("#password_confirm").fill("not-the-same-value");
    await page.getByRole("button", { name: "登録", exact: true }).click();
    await expect(page.getByText("パスワードが一致しません")).toBeVisible();
    await expect(page.locator("#user_id")).toHaveValue(name);
    await expect(page.locator("#password")).toHaveValue("");
    await page.locator("#password").fill("password-for-e2e");
    await page.locator("#password_confirm").fill("password-for-e2e");
    await page.getByRole("button", { name: "登録", exact: true }).click();
    await page.waitForURL("/");
    await openCalories(page);
    await expect(page.locator("#calorie-item-note")).toHaveValue("");
    await expect(restoreDraftButton(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("共有からの追加に失敗しても、直した本文・リスト・タグ・TODOを残す", async ({
  page,
  browser,
}) => {
  const stamp = uniqueTestName("共有の失敗");
  const lists = [`${stamp}_A`, `${stamp}_B`];
  await setupTestLists(browser, lists);
  try {
    await openWhenReady(page, "/share/ingest?text=元の本文");
    const body = page.getByLabel("内容");
    const list = page.getByLabel("リスト");
    await list.selectOption({ label: lists[1] });
    const selected = await list.inputValue();
    await page.getByTestId("tag-editor-input").fill("共有タグ");
    await page.getByTestId("tag-editor-add").click();
    await page.getByLabel("TODO").check();
    // pyfltr: allow-comment — 画面の検査を外して空の本文を送り、サーバーに拒否させる。
    await body.evaluate((element: HTMLTextAreaElement) => {
      element.required = false;
    });
    await body.fill("");
    await page.getByRole("button", { name: "タスクを追加" }).click();
    await expect(page.getByText("入力内容が不正です")).toBeVisible();
    await expect(body).toHaveValue("");
    await expect(list).toHaveValue(selected);
    await expect(page.getByTestId("tag-editor-current")).toContainText(
      "共有タグ",
    );
    await expect(page.getByLabel("TODO")).toBeChecked();
  } finally {
    await cleanupTestLists(browser, lists);
  }
});

test("翻訳の原文を、画面の移動と再読み込みの後にボタンで戻すまで訳さない", async ({
  page,
}) => {
  await openStubbedPage(page);
  const source = page.getByTestId("translate-source-input");
  const target = page.getByTestId("translate-target-output");
  await source.fill("書きかけの原文");
  await expect(target).not.toHaveValue("");
  await page.getByTestId("header-nav-timers").click();
  await expect(page.locator("h1")).toHaveText("タイマー");
  await page.getByTestId("header-nav-translate").click();
  await expect(restoreDraftButton(page)).toBeVisible();
  await expect(source).toHaveValue("");
  await page.reload();
  await expectStubbedPageReady(page);
  await expect(source).toHaveValue("");
  await expect(target).toHaveValue("");
  await restoreDraftButton(page).click();
  await expect(source).toHaveValue("書きかけの原文");
  await expect(source).toBeFocused();
  await expect(target).not.toHaveValue("");
});

test("定期TODOの追加を開くとタイトルを入力でき、書きかけをボタンで戻す", async ({
  page,
  browser,
}) => {
  const list = uniqueTestName("定期の書きかけ");
  await setupTestLists(browser, [list]);
  try {
    await openWhenReady(page, "/");
    await openSchedules(page, list);
    await page.getByTestId("schedule-add-btn").click();
    const title = page.getByTestId("schedule-title-input");
    await expect(title).toBeFocused();
    await page.keyboard.type("weekly");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("schedule-dialog")).toHaveCount(0);
    await openSchedules(page, list);
    await page.getByTestId("schedule-add-btn").click();
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("");
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const weekdays = page.getByTestId("recur-weekday-group");
      const monday = weekdays.getByRole("button", { name: "月" });
      await expect(restoreDraftButton(page)).toBeVisible();
      const before = await requireBoundingBox(monday);
      await monday.click();
      await expect(restoreDraftButton(page)).toHaveCount(0);
      expect(await requireBoundingBox(monday)).toEqual(before);
      await page
        .getByTestId("schedule-dialog")
        .getByRole("button", { name: "キャンセル" })
        .click();
      await page.getByTestId("schedule-add-btn").click();
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await title.fill("weekly");
    await page
      .getByTestId("schedule-dialog")
      .getByRole("button", { name: "キャンセル" })
      .click();
    await page.getByTestId("schedule-add-btn").click();
    await restoreDraftButton(page).click();
    await expect(title).toHaveValue("weekly");
    await expect(title).toBeFocused();
  } finally {
    await cleanupTestLists(browser, [list]);
  }
});
