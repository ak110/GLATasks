import {
  uniqueTestName,
  makeContextOptions,
  setupTestList,
  cleanupTestList,
} from "./helpers/common";
import { test, expect } from "@playwright/test";

const LIST_NAME = `shareテスト_${uniqueTestName("e2e")}`;

test.describe("share/ingest", () => {
  test.beforeAll(async ({ browser }) => {
    await setupTestList(browser, LIST_NAME);
  });

  test.afterAll(async ({ browser }) => {
    await cleanupTestList(browser, LIST_NAME);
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
      `「${LIST_NAME}」にタスクを追加しました。`,
    );
    expect(new URL(page.url()).pathname).toBe("/share/ingest");
  });

  for (const entry of ["Android共有", "右クリック", "ポップアップ"]) {
    test(entry + "から複数タグとTODOを付けて保存できる", async ({ page }) => {
      const title = uniqueTestName(entry);
      const url = "https://example.com/article";
      const params = new URLSearchParams(
        entry === "Android共有" ? { text: title } : { title, url },
      );
      const popup = entry === "ポップアップ";
      if (entry === "Android共有") {
        await page.setViewportSize({ width: 360, height: 740 });
      }
      if (popup) params.set("in_popup", "1");
      const target = "/share/ingest?" + params.toString();
      if (popup) {
        await page.goto("/auth/login");
        await page.setContent(
          `<iframe title="取り込み" width="500" height="500" src="${target}"></iframe>`,
        );
      } else {
        await page.goto(target);
      }
      const form = (popup ? page.frameLocator("iframe") : page).locator("form");
      const list = form.getByLabel("リスト");
      await list.selectOption({ label: LIST_NAME });
      const id = await list.inputValue();
      const input = form.getByTestId("tag-editor-input");
      await input.fill("資料");
      await form.getByTestId("tag-editor-add").click();
      await input.fill("確認");
      await input.press("Enter");
      await expect(form.getByTestId("tag-editor-current")).toHaveCount(2);
      await form.getByLabel("TODO").check();
      const submit = form.getByRole("button", { name: "タスクを追加" });
      await expect(submit).toBeInViewport();
      await submit.click();
      if (popup) {
        const frame = page.frameLocator("iframe");
        const status = frame.getByRole("status").filter({ hasText: LIST_NAME });
        await expect(status.getByRole("heading", { level: 1 })).toHaveText(
          `「${LIST_NAME}」にタスクを追加しました。`,
        );
        await expect(frame.getByRole("heading", { level: 1 })).toHaveCount(1);
      } else {
        await page.waitForURL("/#" + id);
      }
      await page.goto("/#" + id);
      await page.reload();
      const row = page.getByTestId("task-item").filter({ hasText: title });
      await expect(row).toHaveCount(1);
      if (entry !== "Android共有") await expect(row).toContainText(url);
      await expect(
        row.getByTestId("task-tags").getByText("資料", { exact: true }),
      ).toBeVisible();
      await expect(
        row.getByTestId("task-tags").getByText("確認", { exact: true }),
      ).toBeVisible();
      await expect(row.getByTestId("task-kind-todo")).toBeVisible();
      await expect(row.getByRole("checkbox")).not.toBeChecked();
    });
  }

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
