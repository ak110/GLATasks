import { expect, test } from "@playwright/test";
import {
  addTask,
  cleanupTestLists,
  createListFromPage,
  makeContextOptions,
  uniqueTestName,
} from "./helpers/common";

test("表示の種類・検索語・リストが、再読み込み・別のタブ・ほかの画面からの「戻る」で同じ表示になる", async ({
  browser,
}) => {
  const context = await browser.newContext(makeContextOptions());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("console", (message) => {
    if (/hydrat/i.test(message.text())) errors.push(message.text());
  });
  const first = uniqueTestName("表示の保存1");
  const second = uniqueTestName("表示の保存2");
  try {
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
    const showType = page.getByLabel("表示範囲");
    const heading = (name: string) =>
      page.locator("main").getByRole("heading", { name });
    await createListFromPage(page, first, false);
    await expect(heading(first)).toBeVisible();
    await createListFromPage(page, second, false);
    await expect(heading(second)).toBeVisible();
    await addTask(page, "りんごを買う");

    await showType.selectOption({ label: "すべて" });
    await expect(page).toHaveURL(/#\d+\?show=all$/);

    await Promise.all([
      page.reload(),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
    await expect(showType).toHaveValue("all");
    await expect(heading(second)).toBeVisible();

    const other = await context.newPage();
    await Promise.all([
      other.goto(page.url()),
      other.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
    await expect(other.getByLabel("表示範囲")).toHaveValue("all");
    await expect(
      other.locator("main").getByRole("heading", { name: second }),
    ).toBeVisible();
    await other.close();

    await page
      .getByTestId("list-item")
      .filter({ hasText: first })
      .getByTestId("list-select-btn")
      .click();
    await expect(heading(first)).toBeVisible();
    await page.getByTestId("header-nav-timers").click();
    await expect(page).toHaveURL(/\/timers$/);
    await page.goBack();
    await expect(heading(first)).toBeVisible();
    await expect(showType).toHaveValue("all");
    await page.goBack();
    await expect(heading(second)).toBeVisible();
    await expect(showType).toHaveValue("all");

    const search = page.getByTestId("search-input");
    await search.pressSequentially("りんご", { delay: 400 });
    await expect
      .poll(() => new URLSearchParams(page.url().split("?")[1]).get("q"))
      .toBe("りんご");
    await expect(search).toBeFocused();
    await Promise.all([
      page.reload(),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
    await expect(search).toHaveValue("りんご");
    await expect(page.locator("main").getByText("りんごを買う")).toBeVisible();
    await search.fill("");
    await expect(page).toHaveURL(/show=all$/);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await cleanupTestLists(browser, [first, second]);
  }
});

test("通信できない間の検索は、「ない」でなく取得できなかったことを示す", async ({
  page,
  context,
}) => {
  await Promise.all([
    page.goto("/"),
    page.waitForResponse((res) => res.url().includes("/api/trpc")),
  ]);
  const search = page.getByTestId("search-input");
  await expect(search).toBeEditable();
  await context.setOffline(true);
  try {
    await search.fill("通信できない間の検索");
    await expect(
      page.getByText("検索結果を取得できませんでした。"),
    ).toBeVisible();
    await expect(page.getByText("該当するタスクはありません")).toHaveCount(0);
    await context.setOffline(false);
    await expect(page.getByText("該当するタスクはありません")).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
