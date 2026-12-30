import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import {
  addTask,
  advanceClockUntilVisible,
  cleanupTestList,
  cleanupTestLists,
  failClipboardWrite,
  createListFromPage,
  isTrpcUrl,
  makeContextOptions,
  requireBoundingBox,
  restoreDraftButton,
  setupTestList,
  setupTestLists,
  toggleTaskAndWaitForUpdate,
  uniqueTestName,
  waitForSuccessfulMutationResponse,
} from "./helpers/common";
import {
  addItem,
  addRecordNow,
  openCalories,
  openCaloriesAsNewUser,
  openRecordMenu,
} from "./helpers/calorie-page";

const SENT_TIMEOUT = { timeout: 30_000 };

const taskRow = (page: Page, text: string) =>
  page.getByTestId("task-item").filter({ hasText: text });

async function openList(page: Page, listName: string): Promise<void> {
  await Promise.all([
    page.goto("/"),
    page.waitForResponse((response) => response.url().includes("/api/trpc")),
  ]);
  await page
    .getByTestId("list-select-btn")
    .filter({ hasText: listName })
    .click();
  await expect(page.getByTestId("task-add-form")).toBeVisible();
}

async function submitTask(page: Page, text: string): Promise<void> {
  const form = page.getByTestId("task-add-form");
  await form.locator("textarea").fill(text);
  await form.locator('button[type="submit"]').click();
  await expect(form.locator("textarea")).toHaveValue("");
}

async function editTask(page: Page, from: string, to: string): Promise<void> {
  await taskRow(page, from).getByTestId("task-edit-btn").click();
  const dialog = page.getByRole("dialog", { name: "タスクの編集" });
  await dialog.getByLabel("内容").fill(to);
  await dialog.getByTestId("task-edit-save-close-btn").click();
  await expect(dialog).toHaveCount(0);
}

async function openOtherDevice(
  browser: Browser,
  source?: BrowserContext,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(
    makeContextOptions(
      source ? { storageState: await source.storageState() } : {},
    ),
  );
  return { context, page: await context.newPage() };
}

test.describe("タスクの送信", () => {
  const listName = `通信断編集_${uniqueTestName("e2e")}`;

  test.beforeAll(async ({ browser }) => {
    await setupTestList(browser, listName);
  });
  test.afterAll(async ({ browser }) => {
    await cleanupTestList(browser, listName);
  });

  for (const storage of ["通常", "保存先なし"]) {
    test(`編集中に別の端末で変えた本文はタグの保存で残り、本文の衝突時は選べる（${storage}）`, async ({
      page,
      browser,
    }) => {
      const stamp = uniqueTestName("e2e");
      const original = `元_${stamp}`;
      const remote = `別端末_${stamp}`;
      const local = `自分_${stamp}`;
      if (storage === "保存先なし")
        await page.addInitScript(() =>
          Reflect.deleteProperty(Navigator.prototype, "locks"),
        );
      await openList(page, listName);
      const row = await addTask(page, original);
      const other = await openOtherDevice(browser);
      try {
        await openList(other.page, listName);
        await row.getByTestId("task-edit-btn").click();
        const editor = page.getByRole("dialog", { name: "タスクの編集" });
        await expect(editor.getByLabel("内容")).toHaveValue(original);
        await editTask(other.page, original, remote);
        await editor.getByTestId("tag-editor-input").fill("確認用");
        await editor.getByTestId("tag-editor-add").click();
        const saved = waitForSuccessfulMutationResponse(page, "tasks.update");
        await editor.getByTestId("task-edit-save-btn").click();
        await saved;
        await expect(taskRow(other.page, remote)).toContainText("確認用");

        await editor.getByLabel("内容").fill(local);
        await editor.getByTestId("task-edit-save-btn").click();
        await expect(editor).toHaveCount(0);
        if (storage === "保存先なし") {
          await page.getByTestId("header-nav-timers").click();
          await expect(page.locator("h1")).toHaveText("タイマー");
        }
        await page
          .getByTestId("unsent-failures")
          .getByRole("button", { name: "確認する" })
          .click();
        await expect(page.getByTestId("unsent-failure-content")).toContainText(
          local,
        );
        await expect(page.getByTestId("unsent-failure-current")).toContainText(
          remote,
        );
        await page.getByRole("button", { name: /^この内容で上書き/ }).click();
        const confirm = page.getByRole("dialog", { name: "変更の上書き" });
        const release = Promise.withResolvers<void>();
        if (storage === "保存先なし")
          await page.route("**/api/trpc/**", async (route) => {
            if (isTrpcUrl(route.request().url(), "tasks.update"))
              await release.promise;
            await route.continue();
          });
        try {
          await confirm
            .getByRole("button", { name: "上書き", exact: true })
            .press("Enter");
          if (storage === "保存先なし") {
            await confirm
              .getByRole("button", { name: "確認を閉じる" })
              .press("Enter");
            await expect(
              page.getByRole("button", { name: /^破棄:/ }),
            ).toBeDisabled();
          }
        } finally {
          release.resolve();
        }
        await expect(taskRow(other.page, local)).toContainText("確認用");
      } finally {
        await other.context.close();
      }
    });
  }

  test("別の端末と移動先が違う時はリスト名を見て選べる", async ({
    browser,
    page,
    context,
  }) => {
    const local = uniqueTestName("移動先A");
    const remote = uniqueTestName("移動先B");
    await setupTestLists(browser, [local, remote]);
    const other = await openOtherDevice(browser);
    try {
      for (const action of ["上書き", "破棄"]) {
        await openList(page, listName);
        const title = uniqueTestName(action);
        await addTask(page, title);
        await openList(other.page, listName);
        for (const target of [page, other.page]) {
          await taskRow(target, title).getByTestId("task-edit-btn").click();
          await target
            .getByLabel("リスト", { exact: true })
            .selectOption({ label: target === page ? local : remote });
        }
        if (action === "破棄") await context.setOffline(true);
        await other.page.getByTestId("task-edit-save-close-btn").click();
        await expect(
          other.page.getByTestId("task-edit-save-close-btn"),
        ).toHaveCount(0);
        await page.getByTestId("task-edit-save-close-btn").click();
        await expect(page.getByTestId("task-edit-save-close-btn")).toHaveCount(
          0,
        );
        await context.setOffline(false);
        await page
          .getByTestId("unsent-failures")
          .getByRole("button", { name: "確認する" })
          .click();
        await expect(page.getByTestId("unsent-failure-content")).toContainText(
          local,
        );
        await expect(page.getByTestId("unsent-failure-current")).toContainText(
          remote,
        );
        await page
          .getByRole("button", {
            name: action === "破棄" ? /^破棄:/ : /^この内容で上書き/,
          })
          .click();
        await page
          .getByRole("dialog", { name: `変更の${action}` })
          .getByRole("button", { name: action, exact: true })
          .click();
        await expect(page.getByTestId("unsent-failures")).toHaveCount(0);
        await expect(page.getByTestId("unsent-icon")).toHaveCount(0);
        await openList(other.page, action === "破棄" ? remote : local);
        await expect(taskRow(other.page, title)).toBeVisible();
      }
    } finally {
      await other.context.close();
      await cleanupTestLists(browser, [local, remote]);
    }
  });

  test("通信断で保存しても同じリストの行の位置を保つ", async ({
    page,
    context,
  }) => {
    const stamp = uniqueTestName("順序");
    await openList(page, listName);
    const row = await addTask(page, "先に追加" + stamp);
    await addTask(page, "後に追加" + stamp);
    await context.setOffline(true);
    await row.getByTestId("task-edit-btn").press("Enter");
    const text = page.getByRole("dialog").getByLabel("内容");
    await text.fill("保存後" + stamp);
    await text.press("Control+s");
    await expect(
      taskRow(page, "保存後" + stamp).getByTestId("unsent-icon"),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(text).toHaveCount(0);
    const first = taskRow(page, stamp).first();
    await expect(first).toContainText("後に追加");
    await context.setOffline(false);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    await expect(first).toContainText("後に追加");
  });

  for (const another of [false, true]) {
    test(`未送信の編集を開いたまま追加が確定しても添付と書きかけを残す（別タブ送信=${another}）`, async ({
      page,
      context,
    }) => {
      const title = uniqueTestName("添付");
      await openList(page, listName);
      const create = (url: URL) => isTrpcUrl(url.href, "tasks.create");
      await page.route(create, (route) => route.abort());
      await submitTask(page, title);
      const row = taskRow(page, title);
      await expect(row.getByTestId("unsent-icon")).toBeVisible();
      const edit = row.getByTestId("task-edit-btn");
      await edit.press("Enter");
      const dialog = page.getByRole("dialog", { name: "タスクの編集" });
      const text = dialog.getByLabel("内容");
      await text.fill("送信前");
      const sender = another ? await context.newPage() : page;
      const sent = waitForSuccessfulMutationResponse(sender, "tasks.create");
      if (another) await openList(sender, listName);
      else {
        await page.unroute(create);
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
      }
      await sent;
      await expect(row.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
      await expect(row).toHaveCount(1);
      await expect(text).toHaveValue("送信前");
      await text.fill("送信後");
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "memo.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("memo"),
      });
      const file = dialog.getByText("memo.txt", { exact: true });
      await expect(file).toHaveCount(1);
      await page.keyboard.press("Escape");
      await edit.press("Enter");
      await expect(file).toHaveCount(1);
      await restoreDraftButton(dialog).press("Enter");
      await expect(text).toHaveValue("送信後");
    });
  }

  test("追加・編集・完了を受け付け、通信が戻ると別の端末に1件ずつ表示する", async ({
    page,
    context,
    browser,
  }) => {
    const stamp = uniqueTestName("e2e");
    await openList(page, listName);
    await addTask(page, `既存_${stamp}`);

    await context.setOffline(true);
    await submitTask(page, `新規_${stamp}`);
    const added = taskRow(page, `新規_${stamp}`);
    await expect(added.getByTestId("unsent-icon")).toBeVisible();
    await editTask(page, `新規_${stamp}`, `新規の変更_${stamp}`);
    const edited = taskRow(page, `新規の変更_${stamp}`);
    await edited.getByRole("checkbox").click();
    await edited.getByRole("checkbox").click();
    await expect(edited.getByRole("checkbox")).toBeChecked();
    const editor = page.getByRole("dialog", { name: "タスクの編集" });
    await edited.getByTestId("task-edit-btn").click();
    await editor.getByLabel("内容").fill(`書きかけ_${stamp}`);
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await editTask(page, `既存_${stamp}`, `既存の変更_${stamp}`);
    await expect(
      taskRow(page, `既存の変更_${stamp}`).getByTestId("unsent-icon"),
    ).toBeVisible();
    await expect(page.getByTestId("toast-error")).toHaveCount(0);

    await context.setOffline(false);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    await expect(page.getByTestId("unsent-failures")).toHaveCount(0);
    await edited.getByTestId("task-edit-btn").click();
    await expect(editor.getByLabel("内容")).toHaveValue(`新規の変更_${stamp}`);
    await restoreDraftButton(editor).click();
    await expect(editor.getByLabel("内容")).toHaveValue(`書きかけ_${stamp}`);
    await page.keyboard.press("Escape");

    const other = await openOtherDevice(browser);
    try {
      await openList(other.page, listName);
      for (const target of [page, other.page]) {
        await expect(taskRow(target, stamp)).toHaveCount(2);
        await expect(
          taskRow(target, `新規の変更_${stamp}`).getByRole("checkbox"),
        ).toBeChecked();
        await expect(taskRow(target, `既存の変更_${stamp}`)).toHaveCount(1);
      }
    } finally {
      await other.context.close();
    }
  });

  test("再接続時の再取得に失敗しても同じ本文の追加後に元のタスクを編集できる", async ({
    page,
    context,
  }) => {
    const text = uniqueTestName("牛乳");
    const edited = `編集済み_${text}`;
    await openList(page, listName);
    await addTask(page, text, { todo: false });
    const connect = Promise.withResolvers<void>();
    await page.route("**/api/events**", async (route) => {
      await connect.promise;
      await route.continue();
    });
    const rows = taskRow(page, text);
    try {
      await page.reload();
      await expect(rows).toBeVisible();
      await page.route(
        (url) => isTrpcUrl(url.href, "tasks.listActive"),
        (route) => route.abort(),
      );
      const failed = page.waitForEvent("requestfailed", (request) =>
        isTrpcUrl(request.url(), "tasks.listActive"),
      );
      connect.resolve();
      await failed;
    } finally {
      connect.resolve();
    }
    await context.setOffline(true);
    const form = page.getByTestId("task-add-form");
    await form.locator("textarea").fill(text);
    await form.getByTestId("task-add-todo-checkbox").check();
    await form.locator("textarea").press("Control+Enter");
    const unsent = page.getByTestId("unsent-icon");
    await expect(rows.getByTestId("unsent-icon")).toBeVisible();
    const original = rows.filter({ hasNot: unsent });
    await expect(original).toBeVisible();
    const added = rows.filter({ has: unsent });
    for (const control of [
      added.getByRole("checkbox"),
      added.getByTestId("task-edit-btn"),
      added.getByTestId("task-copy-btn"),
    ])
      await expect(control).toHaveAccessibleDescription(/TODO.*まだ送信/);
    const edit = original.getByTestId("task-edit-btn");
    await expect(edit).not.toHaveAccessibleDescription(/TODO|まだ送信/);
    await edit.press("Enter");
    const editor = page.getByRole("dialog", { name: "タスクの編集" });
    await editor.getByLabel("内容").fill(edited);
    await editor.getByTestId("task-edit-save-close-btn").press("Enter");
    await expect(
      taskRow(page, edited).getByTestId("unsent-icon"),
    ).toBeVisible();

    await page.unrouteAll();
    await context.setOffline(false);
    await expect(unsent).toHaveCount(0, SENT_TIMEOUT);
    await page.reload();
    await expect(rows).toHaveCount(2);
    await expect(taskRow(page, edited)).toBeVisible();
    await expect(rows.getByText(text, { exact: true })).toBeVisible();
    await expect(rows.getByTestId("task-kind-todo")).toBeVisible();
  });

  test("応答だけが失われた追加と、送る前に閉じた変更を、開き直した画面が1回だけ反映する", async ({
    page,
    context,
  }) => {
    const stamp = uniqueTestName("e2e");
    await openList(page, listName);
    let creates = 0;
    await context.route("**/api/trpc/**", async (route) => {
      if (isTrpcUrl(route.request().url(), "tasks.create")) {
        creates++;
        if (creates === 1) await route.fetch();
      }
      if (creates > 0) await route.abort();
      else await route.continue();
    });
    await submitTask(page, `応答消失_${stamp}`);
    await editTask(page, `応答消失_${stamp}`, `閉じる前の変更_${stamp}`);
    await expect.poll(() => creates, SENT_TIMEOUT).toBeGreaterThan(1);
    await page.close();
    await context.unrouteAll();

    const reopened = await context.newPage();
    await openList(reopened, listName);
    await expect(reopened.getByTestId("unsent-icon")).toHaveCount(
      0,
      SENT_TIMEOUT,
    );
    await expect(taskRow(reopened, stamp)).toHaveCount(1);
    await reopened.reload();
    await expect(taskRow(reopened, `閉じる前の変更_${stamp}`)).toHaveCount(1);
    await expect(taskRow(reopened, stamp)).toHaveCount(1);
  });

  test("同時刻に別タブで追加したタスクをそれぞれ編集できる", async ({
    page,
    context,
    browser,
  }) => {
    const second = await context.newPage();
    const stamp = uniqueTestName("同時");
    const now = new Date();
    for (const tab of [page, second]) {
      await tab.clock.setFixedTime(now);
      await openList(tab, listName);
    }
    await context.setOffline(true);
    await submitTask(page, `A${stamp}`);
    await expect(taskRow(second, `A${stamp}`)).toBeVisible();
    await submitTask(second, `B${stamp}`);
    await expect(taskRow(page, stamp)).toHaveCount(2);
    for (const title of [`A${stamp}`, `B${stamp}`]) {
      for (const action of ["編集", "コピー"])
        await expect(
          taskRow(page, title).getByRole("button", {
            name: `タスクを${action}: ${title}`,
            exact: true,
          }),
        ).toBeVisible();
    }
    await editTask(page, `B${stamp}`, `変更2${stamp}`);
    await editTask(second, `A${stamp}`, `変更1${stamp}`);
    await context.setOffline(false);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    const other = await openOtherDevice(browser);
    try {
      await openList(other.page, listName);
      await expect(taskRow(other.page, `変更1${stamp}`)).toHaveCount(1);
      await expect(taskRow(other.page, `変更2${stamp}`)).toHaveCount(1);
    } finally {
      await other.context.close();
    }
  });

  test("追加の応答を待つ間に閉じても、開いているタブが追加を送り直す", async ({
    page,
    context,
  }) => {
    const text = `応答待ち_${uniqueTestName("e2e")}`;
    await openList(page, listName);
    const requested = page.waitForRequest((request) =>
      isTrpcUrl(request.url(), "tasks.create"),
    );
    await page.route("**/api/trpc/**", async (route) => {
      if (!isTrpcUrl(route.request().url(), "tasks.create"))
        await route.continue();
    });
    const form = page.getByTestId("task-add-form");
    await form.locator("textarea").fill(text);
    await form.locator('button[type="submit"]').click();
    await requested;
    const reopened = await context.newPage();
    await reopened.addInitScript(() => {
      const query = navigator.locks.query.bind(navigator.locks);
      navigator.locks.query = async () => {
        const snapshot = await query();
        if (
          snapshot.held?.some(({ name }) =>
            name?.startsWith("glatasks-outbox:"),
          )
        ) {
          document.documentElement.dataset.senderChecked = "true";
        }
        return snapshot;
      };
    });
    await reopened.clock.install();
    await openList(reopened, listName);
    await reopened.waitForFunction(
      () => document.documentElement.dataset.senderChecked === "true",
    );
    const resent = waitForSuccessfulMutationResponse(reopened, "tasks.create");
    await page.close();
    await advanceClockUntilVisible(reopened, taskRow(reopened, text), 30_000);
    await resent;
    await expect(taskRow(reopened, text)).toHaveCount(1, SENT_TIMEOUT);
    await expect(reopened.getByTestId("unsent-icon")).toHaveCount(
      0,
      SENT_TIMEOUT,
    );
    await reopened.reload();
    await expect(taskRow(reopened, text)).toHaveCount(1);
  });

  test("別の端末も同じ本文を変えていたら両方を残して知らせ、上書きか破棄を選べる", async ({
    page,
    context,
    browser,
  }) => {
    const stamp = uniqueTestName("e2e");
    await openList(page, listName);
    const other = await openOtherDevice(browser);
    try {
      for (const name of ["上書き", "破棄"])
        await addTask(page, `${name}_${stamp}`);
      await openList(other.page, listName);
      await context.setOffline(true);
      for (const name of ["上書き", "破棄"]) {
        await editTask(
          page,
          `${name}_${stamp}`,
          `${name}自分_${stamp}${"\n長い内容".repeat(30)}`,
        );
        const saved = other.page.waitForResponse((response) =>
          isTrpcUrl(response.url(), "tasks.update"),
        );
        await editTask(
          other.page,
          `${name}_${stamp}`,
          `${name}別端末_${stamp}`,
        );
        expect((await saved).ok()).toBe(true);
      }
      await context.setOffline(false);

      const banner = page.getByTestId("unsent-failures");
      await expect(banner).toContainText("2件", SENT_TIMEOUT);
      await banner.getByRole("button", { name: "確認する" }).click();
      const failures = page.getByTestId("unsent-failures-dialog");
      const failure = (name: string) =>
        failures.getByRole("listitem").filter({ hasText: `${name}自分` });
      const confirmAction = (name: string) =>
        page
          .getByRole("dialog", {
            name: name === "上書き" ? "変更の上書き" : "変更の破棄",
          })
          .filter({ hasText: `「${name}自分_${stamp}」` })
          .getByRole("button", { name, exact: true });
      for (const name of ["上書き", "破棄"]) {
        await expect(taskRow(page, `${name}別端末_${stamp}`)).toHaveCount(1);
        await expect(failure(name)).toContainText(`${name}自分_${stamp}`);
        await expect(failure(name)).toContainText(`${name}別端末_${stamp}`);
        await expect(failure(name)).toContainText(`リスト: ${listName}`);
      }
      await expect(
        failures.getByRole("button", {
          name: /^この内容で上書き/,
          disabled: false,
        }),
      ).toHaveCount(2);
      await failures.getByRole("button", { name: "閉じる" }).focus();
      for (const name of [
        /^この内容で上書き/,
        /^コピー/,
        /^破棄/,
        /^この内容で上書き/,
      ]) {
        await page.keyboard.press("Tab");
        await expect(page.locator(":focus")).toHaveAccessibleName(name);
      }
      await failClipboardWrite(page);
      const copyButton = failure("破棄").getByRole("button", {
        name: /^コピー/,
      });
      await page.setViewportSize({ width: 393, height: 851 });
      await copyButton.evaluate((button) =>
        button.scrollIntoView({ block: "end" }),
      );
      const before = await requireBoundingBox(copyButton);
      const copyError = failure("破棄").getByRole("alert");
      for (let attempt = 0; attempt < 2; attempt++) {
        await copyButton.click();
        await expect(copyError).toHaveText("コピーできませんでした");
        await expect(copyError).toBeInViewport({ ratio: 1 });
        const after = await requireBoundingBox(copyButton);
        expect(Math.abs(after.y - before.y)).toBeLessThan(before.height / 2);
      }
      await expect(copyButton).toBeFocused();
      await page.setViewportSize({ width: 1280, height: 720 });
      await failure("破棄").getByRole("button", { name: /^破棄/ }).dblclick();
      await expect(failures.getByRole("listitem")).toHaveCount(2);
      await confirmAction("破棄").click();
      await expect(failures.getByRole("listitem")).toHaveCount(1);
      await expect(failures.getByRole("list")).toBeFocused();
      await failure("上書き")
        .getByRole("button", { name: /^この内容で上書き/ })
        .click();
      await confirmAction("上書き").click();
      await expect(banner).toHaveCount(0, SENT_TIMEOUT);
      await expect(failures).toHaveCount(0);
      for (const target of [page, other.page]) {
        await expect(taskRow(target, `上書き自分_${stamp}`)).toHaveCount(1);
        await expect(taskRow(target, `破棄別端末_${stamp}`)).toHaveCount(1);
        await expect(taskRow(target, stamp)).toHaveCount(2);
      }
    } finally {
      await other.context.close();
    }
  });

  test("衝突したタスクがその後に削除されていたら、削除されたことを示し、上書きさせない", async ({
    page,
    context,
    browser,
  }) => {
    const stamp = uniqueTestName("e2e");
    const doomed = `削除予定_${stamp}`;
    await setupTestList(browser, doomed);
    await openList(page, doomed);
    await addTask(page, `元_${stamp}`);
    const other = await openOtherDevice(browser);
    try {
      await openList(other.page, doomed);
      await context.setOffline(true);
      await editTask(page, `元_${stamp}`, `自分_${stamp}`);
      const saved = other.page.waitForResponse((response) =>
        isTrpcUrl(response.url(), "tasks.update"),
      );
      await editTask(other.page, `元_${stamp}`, `別端末_${stamp}`);
      expect((await saved).ok()).toBe(true);
      await context.setOffline(false);
      await expect(page.getByTestId("unsent-failures")).toBeVisible(
        SENT_TIMEOUT,
      );
    } finally {
      await other.context.close();
    }
    await cleanupTestList(browser, doomed);
    await page
      .getByTestId("unsent-failures")
      .getByRole("button", { name: "確認する" })
      .click();
    const failures = page.getByTestId("unsent-failures-dialog");
    await expect(failures).toContainText("削除されています");
    await expect(
      failures.getByRole("button", { name: /^この内容で上書き/ }),
    ).toBeDisabled();
  });

  test("後から送った変更をサーバーが受け付けなければ、一覧を元の内容へ戻し、件数を示す", async ({
    page,
    context,
  }) => {
    await page.clock.install();
    const stamp = uniqueTestName("e2e");
    await openList(page, listName);
    await addTask(page, `元_${stamp}`);
    let updates = 0;
    await context.route(
      (url) => isTrpcUrl(url.href, "tasks.update"),
      async (route) => {
        updates++;
        if (updates === 1) await route.abort();
        else await route.fulfill({ status: 500, body: "" });
      },
    );
    await editTask(page, `元_${stamp}`, `変更_${stamp}`);
    await advanceClockUntilVisible(
      page,
      page.getByTestId("unsent-failures"),
      2_000,
    );
    await expect(taskRow(page, `元_${stamp}`)).toHaveCount(1);
    await expect(taskRow(page, `変更_${stamp}`)).toHaveCount(0);
  });

  test("通信できない間は別の画面へ移らず、追加を続けられる", async ({
    page,
    context,
  }) => {
    const stamp = uniqueTestName("e2e");
    await openList(page, listName);
    await context.setOffline(true);
    await page.getByTestId("header-nav-calories").click();
    await expect(page.getByTestId("toast-error")).toContainText(
      "別の画面へ移れません",
    );
    await submitTask(page, `移動後_${stamp}`);
    await expect(
      taskRow(page, `移動後_${stamp}`).getByTestId("unsent-icon"),
    ).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    await page.getByTestId("header-nav-calories").click();
    await expect(page).toHaveURL(/\/calories/);
    await expect(page.locator("#calorie-record-item")).toBeVisible();
    await context.setOffline(true);
    await page.getByTestId("header-nav-tasks").click();
    await expect(
      page.getByTestId("toast-error").filter({ hasText: "移れません" }),
    ).not.toHaveCount(0);
    await expect(page.locator("#calorie-record-item")).toBeVisible();
    await context.setOffline(false);
  });

  test("添付ファイル付きの追加は未送信として受け付けず、入力を残す", async ({
    page,
    context,
  }) => {
    await openList(page, listName);
    const text = `添付_${uniqueTestName("e2e")}`;
    const form = page.getByTestId("task-add-form");
    await form.locator("textarea").fill(text);
    await form.locator('input[type="file"]').setInputFiles({
      name: "memo.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("memo"),
    });
    await context.setOffline(true);
    await form.locator('button[type="submit"]').click();
    await expect(page.getByTestId("toast-error")).toBeVisible();
    await expect(form.locator("textarea")).toHaveValue(text);
    await expect(form).toContainText("memo.txt");
    await context.setOffline(false);
  });
});

for (const storage of ["通常", "容量不足"]) {
  test(`編集中に別の端末で変えたカロリーの数量を残し、衝突した数量を選べる（${storage}）`, async ({
    browser,
  }) => {
    const { context, page } = await openCaloriesAsNewUser(browser);
    const other = await openOtherDevice(browser, context);
    try {
      await addItem(page, "米", "200");
      await addRecordNow(page, "米");
      if (storage === "容量不足")
        await page.evaluate(() => {
          IDBObjectStore.prototype.add = () => {
            throw new DOMException("容量不足", "QuotaExceededError");
          };
        });
      await openCalories(other.page);
      for (const target of [page, other.page]) {
        const row = target.getByTestId("calorie-record-row");
        await openRecordMenu(row);
        await row.getByRole("menuitem", { name: "編集" }).click();
        await target
          .getByRole("dialog", { name: "記録の編集" })
          .locator("#calorie-record-quantity")
          .fill(target === page ? "2" : "3");
      }
      const save = (target: Page) =>
        target
          .getByRole("dialog", { name: "記録の編集" })
          .getByRole("button", { name: "保存", exact: true })
          .click();
      await Promise.all([
        waitForSuccessfulMutationResponse(other.page, "calories.updateRecord"),
        save(other.page),
      ]);
      await save(page);
      await page
        .getByTestId("unsent-failures")
        .getByRole("button", { name: "確認する" })
        .click();
      await expect(page.getByTestId("unsent-failure-content")).toContainText(
        "米 2個",
      );
      await expect(page.getByTestId("unsent-failure-current")).toContainText(
        "米 3個",
      );
      await page.getByRole("button", { name: /^破棄:/ }).click();
      await page
        .getByRole("dialog", { name: "変更の破棄" })
        .getByRole("button", { name: "破棄", exact: true })
        .click();
      await expect(page.getByTestId("unsent-failures")).toHaveCount(0);
      await expect(page.getByTestId("calorie-record-row")).toContainText("600");
    } finally {
      await other.context.close();
      await context.close();
    }
  });
}

test("別タブが未送信の記録を追加した後に書き始めた数量を戻せる", async ({
  browser,
}) => {
  const { context, page } = await openCaloriesAsNewUser(browser);
  try {
    await addItem(page, "米", "200");
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.createRecord"),
      (route) => route.abort(),
    );
    await page.locator("#calorie-record-item").fill("米");
    await page.getByRole("button", { name: "記録を追加", exact: true }).click();
    const row = page.getByTestId("calorie-record-row");
    await expect(row.getByTestId("unsent-icon")).toBeVisible();
    const edit = async () => {
      await openRecordMenu(row);
      await row.getByRole("menuitem", { name: "編集" }).click();
    };
    await edit();
    const sender = await context.newPage();
    await Promise.all([
      waitForSuccessfulMutationResponse(sender, "calories.createRecord"),
      openCalories(sender),
    ]);
    await expect(row.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    await expect(row).toHaveCount(1);
    const dialog = page.getByRole("dialog", { name: "記録の編集" });
    const quantity = dialog.locator("#calorie-record-quantity");
    await quantity.fill("3");
    await page.keyboard.press("Escape");
    await edit();
    await expect(restoreDraftButton(dialog)).toBeVisible();
    await restoreDraftButton(dialog).press("Enter");
    await expect(quantity).toHaveValue("3");
  } finally {
    await context.close();
  }
});

test("通信できない間のカロリーの記録を、通信が戻ると別の端末に1件ずつ表示する", async ({
  browser,
}) => {
  const { context, page } = await openCaloriesAsNewUser(browser);
  const other = await openOtherDevice(browser, context);
  try {
    await addItem(page, "米", "200");
    const add = async (name: string, quantity: string) => {
      await page.locator("#calorie-record-item").fill(name);
      await page.locator("#calorie-record-quantity").fill(quantity);
      await page
        .locator("#calorie-record-item")
        .locator("xpath=ancestor::form")
        .getByRole("button", { name: "記録を追加", exact: true })
        .click();
      await expect(page.locator("#calorie-record-item")).toHaveValue("");
    };
    const row = (target: Page, name: string) =>
      target.getByTestId("calorie-record-row").filter({ hasText: name });
    const change = async (name: string, quantity: string) => {
      await openRecordMenu(row(page, name));
      await row(page, name).getByRole("menuitem", { name: "編集" }).click();
      const dialog = page.getByRole("dialog", { name: "記録の編集" });
      await dialog.locator("#calorie-record-quantity").fill(quantity);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    };
    await add("米", "1");
    await expect(row(page, "米")).toContainText("200");

    const tasks = await context.newPage();
    const list = uniqueTestName("食事");
    await Promise.all([
      tasks.goto("/"),
      tasks.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await createListFromPage(tasks, list);
    const now = new Date();
    await tasks.clock.setFixedTime(now);
    await page.clock.setFixedTime(now);
    await context.setOffline(true);
    await submitTask(tasks, "買い物");
    await add("間食", "150");
    await expect(row(page, "間食").getByTestId("unsent-icon")).toBeVisible();
    await change("間食", "180");
    await editTask(tasks, "買い物", "米を買う");
    await expect(row(page, "間食")).toContainText("180");
    await change("米", "2");
    await change("米", "3");
    await expect(row(page, "米")).toContainText("600");
    await expect(page.getByTestId("calorie-unsent-notice")).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    await expect(page.getByTestId("unsent-failures")).toHaveCount(0);
    await openCalories(other.page);
    for (const target of [page, other.page]) {
      await expect(target.getByTestId("calorie-record-row")).toHaveCount(2);
      await expect(row(target, "間食")).toContainText("180");
      await expect(row(target, "米")).toContainText("600");
    }
    await openList(other.page, list);
    await expect(taskRow(other.page, "米を買う")).toHaveCount(1);
  } finally {
    await other.context.close();
    await context.close();
  }
});

test("ログアウトして別の利用者でログインすると、前の利用者の未送信の操作を見せず、送らない", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { context, page } = await openCaloriesAsNewUser(browser);
  const firstUser = await context.storageState();
  const listName = `前の利用者_${uniqueTestName("e2e")}`;
  const text = `未送信_${uniqueTestName("e2e")}`;
  const isCreate = (url: URL) => isTrpcUrl(url.href, "tasks.create");
  try {
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await createListFromPage(page, listName);
    await context.route(isCreate, (route) => route.abort());
    await submitTask(page, text);
    await expect(taskRow(page, text).getByTestId("unsent-icon")).toBeVisible();
    const stale = await context.newPage();
    await openList(stale, listName);

    await page.getByTestId("account-menu-toggle").click();
    await page.getByTestId("account-logout").click();
    await page.waitForURL(/\/auth\/login/);
    await page.goto("/auth/regist_user");
    const secondUser = `off${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    await page.fill('[name="user_id"]', secondUser);
    await page.fill('[name="password"]', "e2etestpass123");
    await page.fill('[name="password_confirm"]', "e2etestpass123");
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/auth/")),
      page.waitForResponse((response) =>
        isTrpcUrl(response.url(), "tasks.listActive"),
      ),
      page.click('button[type="submit"]'),
    ]);

    // pyfltr: allow-comment — 前の利用者の画面が残っていても、今の利用者としては受け付けない
    const refused = stale.waitForResponse(
      (response) => isCreate(new URL(response.url())),
      SENT_TIMEOUT,
    );
    await context.unrouteAll();
    await stale.bringToFront();
    await stale.evaluate(() => window.dispatchEvent(new Event("online")));
    expect((await refused).status()).toBe(401);
    await stale.close();
    await page.bringToFront();
    await createListFromPage(page, `今の利用者_${uniqueTestName("e2e")}`);
    await addTask(page, `今の利用者のタスク_${uniqueTestName("e2e")}`);
    await expect(page.getByText(text)).toHaveCount(0);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0);
    await expect(page.getByTestId("unsent-failures")).toHaveCount(0);

    await context.clearCookies();
    await context.addCookies(firstUser.cookies);
    // pyfltr: allow-comment — 開発サーバーは多数のモジュールを個別に返す。接続が途中で閉じて画面の読み込みに失敗した時だけ開き直す。
    const listButton = page
      .getByTestId("list-select-btn")
      .filter({ hasText: listName });
    await expect(async () => {
      await page.goto("/");
      await expect(listButton).toBeVisible({ timeout: 10_000 });
    }).toPass({ timeout: 40_000 });
    await listButton.click();
    await expect(taskRow(page, text)).toHaveCount(1);
    await expect(page.getByTestId("unsent-icon")).toHaveCount(0, SENT_TIMEOUT);
    await toggleTaskAndWaitForUpdate(
      page,
      taskRow(page, text).getByRole("checkbox"),
    );
  } finally {
    await context.close();
  }
});

test("記録の追加応答より先に一覧が届いても同じ1件だけを表示する", async ({
  browser,
}) => {
  const { context, page } = await openCaloriesAsNewUser(browser);
  try {
    await addItem(page, "米", "200");
    let committed = false;
    await page.route(
      (url) => isTrpcUrl(url.href, "calories.createRecord"),
      async (route) => {
        if (!committed) {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          committed = true;
        }
        await route.abort();
      },
    );
    await page.locator("#calorie-record-item").fill("米");
    await page
      .getByRole("button", { name: "記録を追加", exact: true })
      .press("Enter");
    const row = page.getByTestId("calorie-record-row");
    await expect(row.getByTestId("unsent-icon")).toBeVisible();
    await openCalories(page);
    await expect(row.getByTestId("unsent-icon")).toBeVisible();
    await expect(page.getByTestId("calorie-record-period")).toBeVisible();
    await expect(row).toHaveCount(1);
    await expect(page.getByTestId("calorie-unsent-notice")).toBeHidden();
  } finally {
    await context.close();
  }
});
