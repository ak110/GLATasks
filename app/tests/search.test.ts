import { createConnection } from "mysql2/promise";
import {
  isTrpcUrl,
  uniqueTestName,
  addTask,
  waitForSuccessfulMutationResponse,
  cleanupTestLists,
  setupTestLists,
} from "./helpers/common";
import {
  expectEmptyStateContrast,
  expectContrast,
} from "./helpers/empty-state-contrast";
import { test, expect, type Page, type Response } from "@playwright/test";

const STAMP = uniqueTestName("e2e");

function requireSuccessfulResponse(
  response: Response,
  procedure: string,
): void {
  if (!response.ok()) {
    throw new Error(`${procedure}がHTTP ${response.status()}で失敗した`);
  }
}

async function selectList(page: Page, listName: string): Promise<void> {
  await page
    .getByTestId("list-select-btn")
    .filter({ hasText: listName })
    .click();
  await page.getByTestId("task-add-form").waitFor({ timeout: 15000 });
}

async function archiveMatchingTasks(page: Page, title: string): Promise<void> {
  const row = page.getByTestId("task-item").filter({ hasText: title });
  await row.getByTestId("task-edit-btn").click();
  const dialog = page.getByRole("dialog").last();
  await dialog.getByRole("checkbox", { name: "完了" }).check();
  const updateResponsePromise = page.waitForResponse((response) =>
    isTrpcUrl(response.url(), "tasks.update"),
  );
  await dialog.getByTestId("task-edit-save-close-btn").click();
  const updateResponse = await updateResponsePromise;
  requireSuccessfulResponse(updateResponse, "tasks.update");
  await expect(row.getByRole("checkbox")).toBeChecked();
  const [clearResponse] = await Promise.all([
    page.waitForResponse((response) =>
      isTrpcUrl(response.url(), "lists.clear"),
    ),
    page.getByTitle("完了済みタスクを非表示にする").click(),
  ]);
  requireSuccessfulResponse(clearResponse, "lists.clear");
  await expect(row).toHaveCount(0, { timeout: 15000 });
}

test("検索の表示種別と選択リスト優先表示が反映される", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);

  const activeListName = `検索アクティブ_${STAMP}`;
  const archivedListName = `検索アーカイブ_${STAMP}`;
  const keyword = `検索分類_${STAMP}`;
  const activeTask = `${keyword}_A1`;
  const activeArchivedTask = `${keyword}_A2`;
  const archivedOrderingTask = `検索順序調整_${STAMP}`;
  const archivedTask = `${keyword}_B1`;
  const archivedArchivedTask = `${keyword}_B2`;

  let archivedList = false;

  try {
    await setupTestLists(browser, [activeListName, archivedListName]);
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await selectList(page, activeListName);
    await addTask(page, activeTask);
    await addTask(page, activeArchivedTask);
    await archiveMatchingTasks(page, activeArchivedTask);

    await selectList(page, archivedListName);
    await addTask(page, archivedOrderingTask);
    await addTask(page, archivedTask);
    await addTask(page, archivedArchivedTask);
    await archiveMatchingTasks(page, archivedArchivedTask);

    const archivedRow = page
      .getByTestId("list-item")
      .filter({ hasText: archivedListName });
    await archivedRow.getByTestId("list-menu-btn").click();
    await archivedRow.getByText("アーカイブ", { exact: true }).click();
    const [archiveResponse] = await Promise.all([
      page.waitForResponse((response) =>
        isTrpcUrl(response.url(), "lists.archive"),
      ),
      page
        .getByRole("dialog")
        .last()
        .getByRole("button", { name: "アーカイブ", exact: true })
        .click(),
    ]);
    requireSuccessfulResponse(archiveResponse, "lists.archive");
    archivedList = true;

    await selectList(page, activeListName);
    const searchInput = page.getByTestId("search-input");
    const showType = page.locator("header select");
    await searchInput.fill(keyword);

    await expect(
      page.getByRole("button", { name: activeTask, exact: true }),
    ).toBeVisible({
      timeout: 15000,
    });
    await expect(
      page.getByRole("button", { name: activeArchivedTask, exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: archivedTask, exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: archivedArchivedTask, exact: true }),
    ).toHaveCount(0);

    await showType.selectOption("archived");
    await expect(
      page.getByRole("button", { name: activeArchivedTask, exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("button", { name: archivedArchivedTask, exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("button", { name: activeTask, exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: archivedTask, exact: true }),
    ).toHaveCount(0);

    await showType.selectOption("all");
    for (const title of [
      activeTask,
      activeArchivedTask,
      archivedTask,
      archivedArchivedTask,
    ]) {
      await expect(
        page.getByRole("button", { name: title, exact: true }),
      ).toBeVisible({
        timeout: 15000,
      });
    }
    const main = page.locator("main");
    const activeGroup = main.getByRole("button", {
      name: activeListName,
      exact: true,
    });
    const archivedGroup = main.getByRole("button", {
      name: archivedListName,
      exact: true,
    });
    await expect(activeGroup).toBeVisible();
    await expect(archivedGroup).toBeVisible();
    const activeGroupBox = await activeGroup.boundingBox();
    const archivedGroupBox = await archivedGroup.boundingBox();
    if (!activeGroupBox || !archivedGroupBox) {
      throw new Error("検索結果グループの境界ボックスを取得できない");
    }
    expect(activeGroupBox.y).toBeLessThan(archivedGroupBox.y);
  } finally {
    if (archivedList) {
      await page.locator("header select").selectOption("all");
      const archivedRow = page
        .getByTestId("list-item")
        .filter({ hasText: archivedListName });
      await archivedRow.getByTestId("list-menu-btn").click();
      const [unarchiveResponse] = await Promise.all([
        page.waitForResponse((response) =>
          isTrpcUrl(response.url(), "lists.unarchive"),
        ),
        archivedRow.getByText("アーカイブ解除", { exact: true }).click(),
      ]);
      requireSuccessfulResponse(unarchiveResponse, "lists.unarchive");
    }
    await cleanupTestLists(browser, [activeListName, archivedListName]);
  }
});

test("検索結果に選択リストが無い場合は受信したグループ順を保つ", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const stamp = uniqueTestName("e2e");
  const firstList = `検索結果先頭_${stamp}`;
  const secondList = `検索結果次点_${stamp}`;
  const emptyList = `検索結果なし_${stamp}`;
  const keyword = `検索順序_${stamp}`;

  try {
    await setupTestLists(browser, [firstList, secondList, emptyList]);
    await page.goto("/");
    await selectList(page, firstList);
    await addTask(page, `${keyword}_1a`);
    await addTask(page, `${keyword}_1b`);
    await selectList(page, secondList);
    await addTask(page, `${keyword}_2`);
    await page.getByTestId("search-input").fill(keyword);

    async function groupTop(listName: string): Promise<number> {
      const group = page.locator("main").getByRole("button", {
        name: listName,
        exact: true,
      });
      await expect(group).toBeVisible();
      const box = await group.boundingBox();
      if (!box) throw new Error("検索結果グループの位置を取得できない");
      return box.y;
    }

    expect(await groupTop(secondList)).toBeLessThan(await groupTop(firstList));
    await page.getByTestId("search-input").fill("");
    await selectList(page, emptyList);
    await page.getByTestId("search-input").fill(keyword);
    expect(await groupTop(firstList)).toBeLessThan(await groupTop(secondList));
  } finally {
    await cleanupTestLists(browser, [firstList, secondList, emptyList]);
  }
});

test("アーカイブと検索をページ巡回し、条件変更とページ境界の移動を反映する", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  const title = uniqueTestName("ページ試験");
  const keyword = uniqueTestName("巡回");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL が必要です");
  const db = await createConnection(databaseUrl);
  try {
    await setupTestLists(browser, [title]);
    const titleAt = (i: number) => `${keyword} ${i}`;
    const data = Array.from({ length: 66 }, (_, i) => [
      i < 51 ? titleAt(i) : titleAt(i) + " active",
      i,
    ]);
    await db.query(
      `INSERT INTO task (list_id, text, sort_order, status, created, updated)
        SELECT l.id, f.text, f.sort_order, IF(f.sort_order < 51, 'archived', 'active'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        FROM list l JOIN (${data.map(() => "SELECT ? AS text, ? AS sort_order").join(" UNION ALL ")}) f
        WHERE l.title = ?`,
      [...data.flat(), title],
    );
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await selectList(page, title);
    const showType = page.locator("header select");
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: width === 360 ? 740 : 720 });
      for (const mode of ["active", "all", "archived"]) {
        const target =
          mode === "active" ? titleAt(65) + " active" : titleAt(40);
        await showType.selectOption(mode);
        await page.getByTestId("search-input").fill(target);
        await page
          .getByRole("button", { name: target, exact: true })
          .press("Enter");
        await expect(
          page.getByTestId("task-item").filter({ hasText: target }),
        ).toBeInViewport({ ratio: 1 });
        await expect(
          page
            .getByTestId("task-item")
            .filter({ hasText: target })
            .getByRole("checkbox"),
        ).toBeFocused();
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await showType.selectOption("archived");
    const pager = page.getByRole("navigation", { name: "ページ切り替え" });
    const next = pager.getByRole("button", { name: "次のページ" });
    const prev = pager.getByRole("button", { name: "前のページ" });
    const rows = page.getByTestId("task-item");
    await expect(rows).toHaveCount(50);
    await next.click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(titleAt(50));
    await expectContrast(
      rows.first().getByTestId("task-text").locator("p").first(),
      true,
    );
    const moved = page.getByRole("button", {
      name: `前のページの末尾へ移す: ${titleAt(50)}`,
    });
    await expect(moved).toBeEnabled();
    await moved.press("Enter");
    await expect(rows.first()).toContainText(titleAt(49));
    await expect(rows.first().getByRole("checkbox")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rows.first().getByTestId("task-edit-btn")).toBeFocused();
    await prev.click();
    await expect(rows.last()).toContainText(titleAt(50));
    const moveNext = page.getByRole("button", {
      name: `次のページの先頭へ移す: ${titleAt(50)}`,
    });
    await expect(moveNext).toBeEnabled();
    await moveNext.press("Enter");
    await expect(rows.last()).toContainText(titleAt(49));
    await expect(rows.last().getByRole("checkbox")).toBeFocused();
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 540 });
    await expect(rows.last().getByRole("checkbox")).toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(rows.last().getByTestId("task-edit-btn")).toBeFocused();
    await expect(rows.last().getByTestId("task-edit-btn")).toBeInViewport();
    await page.setViewportSize(viewport);

    const search = page.getByTestId("search-input");
    const lastResult = page.getByRole("button", {
      name: titleAt(50),
      exact: true,
    });
    await search.fill(keyword);
    await expect(pager).toContainText("1 / 2");
    const destination = pager.getByRole("spinbutton", { name: "ページ番号" });
    await destination.fill("2");
    await destination.press("Enter");
    await expect(lastResult).toBeVisible();
    await expectContrast(lastResult, true);
    await search.fill(`${keyword} 該当なし`);
    await expectEmptyStateContrast(
      page.getByText("該当するタスクはありません", { exact: true }),
    );
    const clear = page.getByRole("button", { name: "検索条件をクリア" });
    const listHash = new URL(page.url()).hash.split("?")[0];
    const expectCleared = async () => {
      await expect(search).toHaveValue("");
      await expect(showType).toHaveValue("active");
      await expect(rows).toHaveCount(15);
      await expect(page).toHaveURL((url) => url.hash === listHash);
    };
    await clear.press("Enter");
    await expectCleared();
    await expect(clear).toBeFocused();
    await page.reload();
    await expectCleared();
    await showType.selectOption("all");
    await clear.click();
    await expectCleared();
    await showType.selectOption("archived");
    await next.click();
    await expect(rows).toHaveCount(1);
    await clear.click();
    await expectCleared();
    await showType.selectOption("archived");
    await search.fill(keyword);
    await expect(pager).toContainText("1 / 2");
    await expect(lastResult).toHaveCount(0);

    await destination.fill("2");
    await destination.press("Enter");
    await lastResult.click();
    await expect(search).toHaveValue("");
    await expect(pager).toContainText("2 / 2");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(titleAt(50));
    await Promise.all([
      waitForSuccessfulMutationResponse(page, "tasks.update"),
      rows.first().getByRole("checkbox").dispatchEvent("click"),
    ]);
    await expect(rows).toHaveCount(50);
    await expect(pager).toHaveCount(0);
  } finally {
    await db.end();
    await cleanupTestLists(browser, [title]);
  }
});

test("入力直後のクリアで反映待ちの検索語も消える", async ({ page }) => {
  await page.clock.install();
  await page.goto("/#?show=active&q=before");
  await expect(page).toHaveURL((url) => url.hash === "#?q=before");
  const input = page.getByTestId("search-input");
  await expect(input).toHaveValue("before");
  // pyfltr: allow-comment — 入力を描画してからタイマーが動く前に、同じタスク内で解除する。
  const immediate = await page.evaluate(async () => {
    const field = document.querySelector<HTMLInputElement>(
      '[data-testid="search-input"]',
    )!;
    field.value = "after";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    const heading = document.querySelector("main h2")?.textContent;
    document
      .querySelector<HTMLButtonElement>('[data-testid="search-clear"]')!
      .click();
    await Promise.resolve();
    return { heading, hash: location.hash };
  });
  expect(immediate.heading).toContain("after");
  expect(immediate.hash).toBe("");
  await expect(input).toHaveValue("");
  await page.clock.fastForward(1000);
  await expect(page).toHaveURL((url) => !url.hash);
});

for (const title of ["タイトルあり", ""]) {
  test(`一覧と検索結果で幅を変えてメモを展開できる（${title || "タイトルなし"}）`, async ({
    page,
    browser,
  }) => {
    const keyword = uniqueTestName("折り返し");
    const notes = keyword + "N".repeat(190);
    await setupTestLists(browser, [keyword]);
    try {
      await page.setViewportSize({ width: 1600, height: 900 });
      await Promise.all([
        page.goto("/"),
        page.waitForResponse((response) =>
          response.url().includes("/api/trpc"),
        ),
      ]);
      await selectList(page, keyword);
      const errors = await page.evaluateHandle(() => {
        const messages: string[] = [];
        window.addEventListener("error", (event) => {
          if (event.message.includes("ResizeObserver"))
            messages.push(event.message);
        });
        return messages;
      });
      await addTask(page, `${title}\n${notes}`);
      const expand = page.getByRole("button", { name: "notesを展開" });
      const collapse = page.getByRole("button", { name: "notesを折りたたむ" });
      for (const view of ["一覧", "検索結果"]) {
        if (view === "検索結果") {
          await page.getByTestId("search-input").fill(keyword);
          await expect(
            page.getByRole("button", { name: title || notes, exact: true }),
          ).toBeVisible();
        }
        await expect(expand).toHaveCount(0);
        await page.setViewportSize({ width: 720, height: 900 });
        await expand.click();
        await collapse.click();
        await expect(expand).toBeVisible();
        await page.setViewportSize({ width: 1600, height: 900 });
        await expect(expand).toHaveCount(0);
        expect(await errors.jsonValue(), view).toEqual([]);
      }
    } finally {
      await cleanupTestLists(browser, [keyword]);
    }
  });
}
test("検索後の一覧で未通知の追加とページ判定後の移動を反映する", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  const list = uniqueTestName("再確認");
  const extra = uniqueTestName("新着リスト");
  const keyword = uniqueTestName("順序");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL が必要です");
  const db = await createConnection(databaseUrl);
  try {
    await setupTestLists(browser, [list]);
    await Promise.all([
      page.goto("/"),
      waitForSuccessfulMutationResponse(page, "tasks.listActive"),
    ]);
    await selectList(page, list);
    const names = Array.from({ length: 52 }, (_, i) => keyword + "_" + i);
    await db.query(
      `INSERT INTO task(list_id,text,sort_order,status,created,updated)
    SELECT l.id,f.text,f.sort_order,IF(f.sort_order=51,'active','archived'),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
    FROM list l JOIN (${names.map(() => "SELECT ? AS text, ? AS sort_order").join(" UNION ALL ")}) f
    WHERE l.title=?`,
      [...names.flatMap((name, i) => [name, i]), list],
    );
    const jump = async (name: string) => {
      await page.getByTestId("search-input").fill(name);
      await page.getByRole("button", { name, exact: true }).press("Enter");
      await expect(
        page.getByTestId("task-item").filter({ hasText: name }),
      ).toBeInViewport({ ratio: 1 });
    };
    await jump(names[51]);
    await page.locator("header select").selectOption("archived");
    await expect(page.getByTestId("task-item")).toHaveCount(50);
    await page.route(
      (url) => isTrpcUrl(url.href, "tasks.findArchivePage"),
      async (route) => {
        const response = await route.fetch();
        await db.query("UPDATE task SET sort_order=-1 WHERE text=?", [
          names[50],
        ]);
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await jump(names[49]);
    const later = uniqueTestName("同じページ");
    const insert = async (title: string, name: string) =>
      db.query(
        "INSERT INTO task(list_id,text,sort_order,status,created,updated) SELECT id,?,99,'archived',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM list WHERE title=?",
        [name, title],
      );
    await insert(list, later);
    await jump(later);
    await db.query(
      "INSERT INTO list(user_id,title,last_updated) SELECT user_id,?,CURRENT_TIMESTAMP FROM list WHERE title=?",
      [extra, list],
    );
    const foreign = uniqueTestName("別リストの行");
    await insert(extra, foreign);
    await jump(foreign);
  } finally {
    await db.end();
    await cleanupTestLists(browser, [list, extra]);
  }
});

test("検索結果を開いた後に一覧を再試行しても選んだ行に移る", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  const list = uniqueTestName("復旧");
  const other = uniqueTestName("別リスト");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL が必要です");
  const db = await createConnection(databaseUrl);
  try {
    await setupTestLists(browser, [other, list]);
    const names = Array.from({ length: 40 }, (_, i) => list + "_" + i);
    await db.query(
      `INSERT INTO task(list_id,text,sort_order,status,created,updated)
    SELECT l.id,f.text,f.sort_order,IF(f.sort_order<20,'active','archived'),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
    FROM list l JOIN (${names.map(() => "SELECT ? AS text, ? AS sort_order").join(" UNION ALL ")}) f
    WHERE l.title=?`,
      [...names.flatMap((name, i) => [name, i]), list],
    );
    let failing = "";
    const requests: string[] = [];
    await page.route("**/api/trpc/**", async (route) => {
      const url = route.request().url();
      if (isTrpcUrl(url, "tasks.listActive"))
        requests.push(decodeURIComponent(url));
      if (!failing || !isTrpcUrl(url, failing)) return route.continue();
      const procedures = new URL(url).pathname.split("/").at(-1)!.split(",");
      const response = await route.fetch();
      const results = await response.json();
      await route.fulfill({
        response,
        json: procedures.map((name, i) =>
          name === failing
            ? {
                error: {
                  message: "取得失敗",
                  code: -32603,
                  data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
                },
              }
            : results[i],
        ),
      });
    });
    for (const [mode, procedure] of [
      ["all", "lists.list"],
      ["active", "tasks.listActive"],
      ["archived", "tasks.listPage"],
    ]) {
      failing = procedure;
      const name = mode === "active" ? names[19] : names[39];
      await page.goto("about:blank");
      await page.goto("/#?show=" + mode + "&q=" + encodeURIComponent(name));
      const result = page.getByRole("button", { name, exact: true });
      await expect(result).toBeVisible();
      if (mode === "all")
        expect(requests.some((url) => url.includes("archiveListId"))).toBe(
          false,
        );
      await result.press("Enter");
      const retry = page.getByRole("button", { name: "再試行" });
      await expect(retry).toBeVisible({ timeout: 10000 });
      failing = "";
      await retry.press("Enter");
      const row = page.getByTestId("task-item").filter({ hasText: name });
      await expect(row).toBeInViewport({ ratio: 1 });
      await expect(row.getByRole("checkbox")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(row.getByTestId("task-edit-btn")).toBeFocused();
    }
  } finally {
    await db.end();
    await cleanupTestLists(browser, [list, other]);
  }
});
