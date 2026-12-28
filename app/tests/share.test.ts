import {
  advanceClockUntilVisible,
  uniqueTestName,
  makeContextOptions,
  addTask,
  setupTestLists,
  cleanupTestLists,
  toggleTaskAndWaitForUpdate,
  waitForSuccessfulMutationResponse,
  setupTestList,
  cleanupTestList,
} from "./helpers/common";
import { contextMenuPath, popupPath } from "./helpers/chrome-extension";
import { expectGroupsReadable } from "./helpers/grouping";
import { test, expect, type Page } from "@playwright/test";

const LIST_NAME = `000_shareテスト_${uniqueTestName("e2e")}`;

const OTHER_LIST = uniqueTestName("旅行リスト");
const ENTRIES = ["Android共有", "右クリック", "ポップアップ"];
const EMPTY_LISTS = ENTRIES.map((entry) => uniqueTestName(entry + "空"));
const LISTS = [LIST_NAME, OTHER_LIST, ...EMPTY_LISTS];

async function addTaggedTask(page: Page, ...tags: string[]) {
  const form = page.getByTestId("task-add-form");
  await form.locator("textarea").focus();
  const input = form.getByTestId("tag-editor-input");
  for (const tag of tags) {
    await input.fill(tag);
    await input.press("Enter");
  }
  return addTask(page, uniqueTestName("候補元"));
}

async function openShare(page: Page, entry: string, title: string) {
  const url = "https://example.com/article";
  if (entry === "Android共有") {
    await page.setViewportSize({ width: 360, height: 740 });
  }
  if (entry === "ポップアップ") {
    const path = await popupPath({ title, url });
    await page.goto("/auth/login");
    await page.setContent(
      `<iframe title="取り込み" width="500" height="500" src="${path.replaceAll("&", "&amp;")}"></iframe>`,
    );
    return page.frameLocator("iframe").locator("form");
  }
  await page.goto(
    entry === "右クリック"
      ? contextMenuPath(
          { linkUrl: url, selectionText: title },
          { title: "リンクのあるページ", url: "https://example.com/" },
        )
      : "/share/ingest?" + new URLSearchParams({ text: title }).toString(),
  );
  return page.locator("form");
}

test.describe("share/ingest", () => {
  test.beforeAll(async ({ browser }) => {
    await setupTestLists(browser, LISTS);
    const page = await browser.newPage(makeContextOptions());
    try {
      await Promise.all([
        page.goto("/"),
        waitForSuccessfulMutationResponse(page, "lists.list"),
      ]);
      const lists = page.getByTestId("list-select-btn");
      await lists.filter({ hasText: OTHER_LIST }).click();
      await addTaggedTask(page, "旅行");
      await lists.filter({ hasText: LIST_NAME }).click();
      const archived = await addTaggedTask(page, "過去");
      const checkbox = archived.getByRole("checkbox");
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await Promise.all([
        waitForSuccessfulMutationResponse(page, "lists.clear"),
        page.getByTitle("完了済みタスクを非表示にする").click(),
      ]);
      await expect(archived).toHaveCount(0);
      await addTaggedTask(page, "確認", "資料");
      await addTaggedTask(page, "確認");
      const form = page.getByTestId("task-add-form");
      await form.locator("textarea").focus();
      await expect(form.getByTestId("tag-editor-candidate")).toHaveText([
        "確認",
        "資料",
      ]);
    } finally {
      await page.close();
    }
  });

  test.afterAll(async ({ browser }) => {
    await cleanupTestLists(browser, LISTS);
  });

  test("title と url を渡すとフォームに初期値が表示される", async ({
    page,
  }) => {
    const title = "テストページ";
    const url = "https://example.com/test";
    await page.goto(
      `/share/ingest?title=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`,
    );
    await expect(page.locator("h1")).toHaveText("タスクを追加");
    const textareaValue = await page.locator("#text").inputValue();
    expect(textareaValue).toContain(title);
    expect(textareaValue).toContain(url);
  });

  test("閉じるボタンが存在しない", async ({ page }) => {
    await page.goto("/share/ingest?title=test");
    await expect(page.locator('button:has-text("閉じる")')).not.toBeVisible();
  });

  test("正規化後に同じリンクがあれば句読点や括弧が付いても追加しない", async ({
    page,
  }) => {
    const url = "https://example.org/a";
    await page.goto(
      await popupPath({ title: `関連 (${url}?utm_source=test)。`, url }),
    );
    await expect(page.getByLabel("内容")).toHaveValue(`関連 (${url})。`);
    await page.goto(
      "/share/ingest?" + new URLSearchParams({ text: `参照 ${url}。`, url }),
    );
    await expect(page.getByLabel("内容")).toHaveValue(`参照 ${url}。`);
  });

  test("HTMLでサイズ超過を返されたら自動再送せず、内容を直して追加できる", async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto("/share/ingest?text=共有&in_popup=1");
    const submit = page.getByRole("button", { name: "タスクを追加" });
    await expect(submit).toBeEnabled();
    await page.getByLabel("リスト").selectOption({ label: OTHER_LIST });
    const body = page.getByLabel("内容");
    await body.fill("長い本文");
    let posts = 0;
    await page.route("**/share/ingest?*", (route) => {
      if (route.request().method() !== "POST" || ++posts > 1)
        return route.continue();
      return route.fulfill({
        status: 413,
        contentType: "text/html",
        body: "<h1>Too Large</h1>",
      });
    });
    await submit.click();
    await expect(page.getByRole("alert")).toContainText("サイズ");
    await expect(body).toBeEditable();
    await expect(body).toHaveValue("長い本文");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.clock.fastForward(30_000);
    await body.fill("短文");
    await submit.click();
    await expect(page.getByTestId("ingest-added")).toContainText(OTHER_LIST);
    expect(posts).toBe(2);
  });

  for (const popup of [false, true]) {
    test(
      (popup ? "確定後の応答喪失" : "送信前の切断") +
        "から自動で復帰し、直した内容と共有元を1件だけ保存する",
      async ({ page }) => {
        const url = "https://example.org/a";
        const title = popup
          ? `関連 ${url}bc`
          : `検索 https://example.net/?link=${url}`;
        const path = popup
          ? await popupPath({ title, url })
          : "/share/ingest?" + new URLSearchParams({ text: title, url });
        if (popup) await page.clock.install();
        await page.goto(path);
        const body = page.getByLabel("内容");
        await expect(body).toHaveValue(`${title}\n\n${url}`);
        const stamp = uniqueTestName("共有元");
        const edited = `${stamp} ${await body.inputValue()}`;
        await body.fill(edited);
        const list = page.getByLabel("リスト");
        const tag = page.getByTestId("tag-editor-input");
        await expect(tag).toBeEnabled();
        await list.selectOption({ label: OTHER_LIST });
        const id = await list.inputValue();
        await tag.fill("旅行");
        const todo = page.getByLabel("TODO");
        await todo.check();

        let interrupted = true;
        const committed = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        if (popup) {
          await page.route("**/share/ingest?*", async (route) => {
            if (route.request().method() !== "POST") return route.continue();
            if (!interrupted) return route.fulfill({ status: 408 });
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            committed.resolve();
            await release.promise;
            await route.abort("connectionreset");
          });
        } else {
          await page.context().setOffline(true);
        }
        await body.press("Control+Enter");
        if (popup) {
          try {
            await committed.promise;
            await expect(
              page.getByRole("button", { name: "タスクを追加" }),
            ).toBeDisabled();
            await body.press("Control+Enter");
          } finally {
            release.resolve();
          }
        }
        await expect(page.getByText(/自動で再送/)).toBeVisible();
        await expect(body).toHaveValue(edited);
        await expect(list).toHaveValue(id);
        await expect(list).toBeDisabled();
        await expect(tag).toHaveValue("旅行");
        await expect(tag).toBeDisabled();
        await expect(todo).toBeChecked();
        await expect(todo).toBeDisabled();
        await expectGroupsReadable(page, "共有の再送待ち");
        interrupted = false;
        if (popup) {
          await advanceClockUntilVisible(
            page,
            page.getByText(/時間をおいて再試行/),
            3000,
          );
          await page.unroute("**/share/ingest?*");
          await page.getByRole("button", { name: "再試行" }).click();
          await expect(page.getByTestId("ingest-added")).toContainText(
            OTHER_LIST,
          );
          await page.goto("/#" + id);
        } else {
          await page.context().setOffline(false);
          await page.waitForURL("/#" + id);
        }
        await page.reload();
        const row = page.getByTestId("task-item").filter({ hasText: stamp });
        await expect(row).toHaveCount(1);
        await expect(row.getByTestId("task-tags")).toHaveText("旅行");
        await expect(row.getByTestId("task-kind-todo")).toBeVisible();
        await expect(
          row.getByRole("link", { name: url, exact: true }),
        ).toHaveAttribute("href", url);
        if (popup) {
          await page.goto(path);
          await expect(tag).toBeEnabled();
          await body.fill(edited);
          await list.selectOption({ label: OTHER_LIST });
          await tag.fill("旅行");
          await todo.check();
          await page.getByRole("button", { name: "タスクを追加" }).click();
          await expect(page.getByTestId("ingest-added")).toContainText(
            OTHER_LIST,
          );
          await page.goto("/#" + id);
          await expect(row).toHaveCount(2);
        }
      },
    );
  }

  test("フォームを送信するとメインページへリダイレクトされる", async ({
    page,
  }) => {
    await page.goto("/share/ingest?title=ingestテスト");
    await expect(page.locator("#list_id option")).not.toHaveCount(0, {
      timeout: 10000,
    });
    await page.locator("#list_id").selectOption({ index: 0 });
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/#\d+$/, { timeout: 10000 });
    await expect(page.locator("main")).toBeVisible({ timeout: 10000 });
  });

  test("拡張のポップアップから追加すると同じ画面で結果を表示し、拡張からの埋め込みを保つ", async ({
    page,
  }) => {
    await page.goto("/share/ingest?title=popupテスト&in_popup=1");
    await expect(page.locator("#list_id option")).not.toHaveCount(0, {
      timeout: 10000,
    });
    await page.locator("#list_id").selectOption({ label: LIST_NAME });
    const [response] = await Promise.all([
      page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === "/share/ingest" &&
          res.request().method() === "POST",
      ),
      page.click('button[type="submit"]'),
    ]);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-security-policy"]).toBe(
      "frame-ancestors 'self' chrome-extension:",
    );
    await expect(page.getByTestId("ingest-added")).toHaveText(
      `追加先：${LIST_NAME}`,
    );
    expect(new URL(page.url()).pathname).toBe("/share/ingest");
  });

  for (const [index, entry] of ENTRIES.entries()) {
    test(
      entry + "からリスト別の候補を選び複数タグとTODOを付けて保存できる",
      async ({ page }) => {
        const title = uniqueTestName(entry);
        const form = await openShare(page, entry, title);
        const list = form.getByLabel("リスト");
        const candidates = form.getByTestId("tag-editor-candidate");
        await expect(list.locator("option:checked")).toHaveText(LIST_NAME);
        await expect(candidates).toHaveText(["確認", "資料"]);
        await list.selectOption({ label: OTHER_LIST });
        await expect(candidates).toHaveText(["旅行"]);
        await list.selectOption({ label: LIST_NAME });
        await expect(candidates).toHaveText(["確認", "資料"]);
        const id = await list.inputValue();
        const candidate = candidates.filter({ hasText: "資料" });
        const color = await candidate.evaluate(
          (el) => getComputedStyle(el).backgroundColor,
        );
        await candidate.click();
        await expect(candidates).toHaveText(["確認"]);
        await form.getByRole("button", { name: "タグ 資料 を外す" }).click();
        await expect(candidate).toBeVisible();
        await candidate.click();
        const input = form.getByTestId("tag-editor-input");
        await input.fill("確認");
        await input.press("Enter");
        await expect(form.getByTestId("tag-editor-current")).toHaveCount(2);
        await form.getByLabel("TODO").check();
        const submit = form.getByRole("button", { name: "タスクを追加" });
        await expect(submit).toBeInViewport();
        await submit.click();
        if (entry === "ポップアップ") {
          const frame = page.frameLocator("iframe");
          const status = frame
            .getByRole("status")
            .filter({ hasText: LIST_NAME });
          await expect(status).toHaveText(`追加先：${LIST_NAME}`);
          await expect(frame.getByRole("heading", { level: 1 })).toHaveCount(1);
        } else {
          await page.waitForURL("/#" + id);
        }
        await page.goto("/#" + id);
        await page.reload();
        const row = page.getByTestId("task-item").filter({ hasText: title });
        await expect(row).toHaveCount(1);
        if (entry !== "Android共有")
          await expect(row).toContainText("https://example.com/article");
        await expect(
          row.getByTestId("task-tags").getByText("資料", { exact: true }),
        ).toHaveCSS("background-color", color);
        await expect(
          row.getByTestId("task-tags").getByText("確認", { exact: true }),
        ).toBeVisible();
        await expect(row.getByTestId("task-kind-todo")).toBeVisible();
        await expect(row.getByRole("checkbox")).not.toBeChecked();
      },
    );

    test(
      entry + "の候補がないリストではタグなしでも手入力でも追加できる",
      async ({ page }) => {
        const emptyList = EMPTY_LISTS[index];
        for (const tag of ["", "手入力"]) {
          const title = uniqueTestName(entry);
          const form = await openShare(page, entry, title);
          const candidates = form.getByTestId("tag-editor-candidate");
          await expect(candidates).toHaveCount(2);
          const list = form.getByLabel("リスト");
          await Promise.all([
            waitForSuccessfulMutationResponse(page, "tasks.list"),
            list.selectOption({ label: emptyList }),
          ]);
          await expect(candidates).toHaveCount(0);
          const id = await list.inputValue();
          if (tag) await form.getByTestId("tag-editor-input").fill(tag);
          await form.getByRole("button", { name: "タスクを追加" }).click();
          if (entry === "ポップアップ") {
            await expect(
              page.frameLocator("iframe").getByTestId("ingest-added"),
            ).toContainText(emptyList);
          } else {
            await page.waitForURL("/#" + id);
          }
          await page.goto("/#" + id);
          await page.reload();
          const row = page.getByTestId("task-item").filter({ hasText: title });
          await expect(row).toHaveCount(1);
          if (tag) await expect(row.getByTestId("task-tags")).toHaveText(tag);
          else await expect(row.getByTestId("task-tags")).toHaveCount(0);
        }
      },
    );
  }

  test("タグ候補の取得に失敗しても入力を保ち、再試行できる", async ({
    page,
  }) => {
    let fail = true;
    await page.route("**/api/trpc/**", async (route) => {
      const procedures = new URL(route.request().url()).pathname
        .slice("/api/trpc/".length)
        .split(",");
      const index = procedures.indexOf("tasks.list");
      if (!fail || index < 0) return route.continue();
      const response = await route.fetch();
      const json: unknown[] = await response.json();
      json[index] = {
        error: {
          message: "タグ候補の取得失敗",
          code: -32603,
          data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
        },
      };
      await route.fulfill({ response, json });
    });
    const title = uniqueTestName("再試行");
    const form = await openShare(page, "Android共有", title);
    const input = form.getByTestId("tag-editor-input");
    await input.fill("手入力");
    const alert = form.getByRole("alert");
    await expect(alert).toContainText("タグ候補を取得できませんでした");
    await expect(page.getByTestId("toast-error")).toHaveCount(0);
    await expect(
      form.getByRole("button", { name: "タスクを追加" }),
    ).toBeEnabled();
    fail = false;
    await alert.getByRole("button", { name: "再試行" }).click();
    await expect(form.getByTestId("tag-editor-candidate")).toHaveText([
      "確認",
      "資料",
    ]);
    await expect(alert).toHaveCount(0);
    await expect(input).toHaveValue("手入力");
    await expect(form.getByLabel("内容")).toHaveValue(title);
  });

  for (const mode of ["タグのみ", "TODOのみ", "指定を解除", "指定なし"]) {
    test(mode + "で保存した種別とタグを確認できる", async ({ page }) => {
      const title = uniqueTestName(mode);
      await page.goto("/share/ingest?text=" + encodeURIComponent(title));
      await page.getByLabel("リスト").selectOption({ label: LIST_NAME });
      const input = page.getByTestId("tag-editor-input");
      const todo = page.getByLabel("TODO");
      if (mode === "タグのみ") await input.fill("資料");
      if (mode === "TODOのみ") await todo.check();
      if (mode === "指定を解除") {
        await input.fill("確認");
        await input.press("Enter");
        await page.getByRole("button", { name: "タグ 確認 を外す" }).click();
        await todo.check();
        await todo.uncheck();
      }
      await page.getByRole("button", { name: "タスクを追加" }).click();
      await page.waitForURL(/\/#\d+$/);
      await page.reload();
      const row = page.getByTestId("task-item").filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId("task-kind-todo")).toHaveCount(
        mode === "TODOのみ" ? 1 : 0,
      );
      if (mode === "タグのみ") {
        await expect(row.getByTestId("task-tags")).toHaveText("資料");
      } else {
        await expect(row.getByTestId("task-tags")).toHaveCount(0);
      }
    });
  }

  test("タグが33個のときは追加できず、減らしてから1件だけ登録できる", async ({
    page,
  }) => {
    const title = uniqueTestName("上限");
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto("/share/ingest?text=" + encodeURIComponent(title));
    await page.getByLabel("リスト").selectOption({ label: LIST_NAME });
    const input = page.getByTestId("tag-editor-input");
    for (let i = 1; i <= 33; i++) {
      await input.fill("分類" + i);
      await input.press("Enter");
    }
    const submit = page.getByRole("button", { name: "タスクを追加" });
    await expect(page.getByRole("alert")).toContainText("32個");
    await expect(submit).toBeDisabled();
    await page.getByRole("button", { name: "タグ 分類33 を外す" }).click();
    await expect(submit).toBeEnabled();
    await submit.click();
    await page.waitForURL(/\/#\d+$/);
    await page.reload();
    const row = page.getByTestId("task-item").filter({ hasText: title });
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("task-tags").getByText(/^分類/)).toHaveCount(
      32,
    );
  });

  test("text パラメータがフォームに反映される", async ({ page }) => {
    const title = "テストページ";
    const text = "共有テキスト";
    const url = "https://example.com/test";
    await page.goto(
      `/share/ingest?title=${encodeURIComponent(title)}&text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`,
    );
    const textareaValue = await page.locator("#text").inputValue();
    expect(textareaValue).toContain(title);
    expect(textareaValue).toContain(text);
    expect(textareaValue).toContain(url);
  });

  test("共有追加したタスクが別コンテキストのメインページへSSEで反映される", async ({
    browser,
  }) => {
    const listName = `共有追加SSE_${uniqueTestName("e2e")}`;
    const taskTitle = `共有追加タスク_${uniqueTestName("e2e")}`;
    await setupTestList(browser, listName);

    const ctxOptions = makeContextOptions();

    const ctxView = await browser.newContext(ctxOptions);
    const ctxShare = await browser.newContext(ctxOptions);

    try {
      const pageView = await ctxView.newPage();
      await Promise.all([
        pageView.goto("/"),
        pageView.waitForResponse((res) => res.url().includes("/api/trpc")),
      ]);
      await pageView.click(
        `[data-testid="list-select-btn"]:has-text("${listName}")`,
      );
      await pageView
        .locator('[data-testid="task-add-form"]')
        .waitFor({ timeout: 15000 });

      const pageShare = await ctxShare.newPage();
      await pageShare.goto(
        `/share/ingest?title=${encodeURIComponent(taskTitle)}`,
      );
      await expect(pageShare.locator("#list_id option")).not.toHaveCount(0, {
        timeout: 10000,
      });
      await pageShare.locator("#list_id").selectOption({ label: listName });
      await pageShare.click('button[type="submit"]');
      await pageShare.waitForURL(/\/#\d+$/, { timeout: 10000 });

      await expect(
        pageView
          .locator('[data-testid="task-item"]')
          .filter({ hasText: taskTitle }),
      ).toBeVisible({ timeout: 15000 });
    } finally {
      await ctxShare.close();
      await ctxView.close();
      await cleanupTestList(browser, listName);
    }
  });
});
