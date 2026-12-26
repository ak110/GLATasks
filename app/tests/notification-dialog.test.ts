import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addTask,
  cleanupTestList,
  isTrpcUrl,
  requireBoundingBox,
  setupTestList,
  uniqueTestName,
  waitForSuccessfulMutationResponse,
} from "./helpers/common";

const LIST_NAME = `通知とダイアログ_${uniqueTestName("e2e")}`;
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1280, height: 640 },
  { width: 393, height: 800 },
  { width: 320, height: 640 },
];

async function openList(page: Page) {
  await Promise.all([
    page.goto("/"),
    page.waitForResponse((response) => response.url().includes("/api/trpc")),
  ]);
  await page
    .getByTestId("list-select-btn")
    .filter({ hasText: LIST_NAME })
    .click();
}

async function openSchedules(page: Page) {
  const row = page.getByTestId("list-item").filter({ hasText: LIST_NAME });
  await row.hover();
  await row.getByTestId("list-menu-btn").click();
  await page.getByTestId("list-schedules-btn").click();
  await expect(page.getByTestId("schedule-dialog")).toBeVisible();
}

async function failRequests(page: Page, procedure: string) {
  await page.route("**/api/trpc/**", (route) =>
    isTrpcUrl(route.request().url(), procedure)
      ? route.fulfill({ status: 500, body: "{}" })
      : route.continue(),
  );
}

async function spokenText(page: Page): Promise<string> {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  await session.detach();
  return nodes
    .filter(({ ignored }) => !ignored)
    .map(({ name }) => name?.value ?? "")
    .join("\n");
}

async function failByPressing(page: Page, button: Locator) {
  await button.scrollIntoViewIfNeeded();
  const before = await requireBoundingBox(button);
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  await page.mouse.click(x, y);
  await expect(page.getByTestId("toast-error")).toHaveCount(1);
  const pressable = () =>
    button.evaluate(
      (element, [x, y]) => element.contains(document.elementFromPoint(x, y)),
      [x, y] as const,
    );
  expect(await pressable()).toBe(true);
  const retried = page.waitForResponse((response) => response.status() === 500);
  await page.mouse.click(x, y);
  await retried;
  await expect(page.getByTestId("toast-error")).toHaveCount(1);
  expect(await pressable()).toBe(true);
}

async function expectUsable(page: Page, dialogs: number) {
  const toast = page.getByTestId("toast-error");
  await expect(toast).toHaveCount(1);
  const message = (await toast.textContent())!.trim();
  expect(await spokenText(page)).toContain(message);
  await toast.getByText(message).click();
  await expect(page.locator("dialog[open]")).toHaveCount(dialogs);
  await toast.getByRole("button", { name: "エラー通知を閉じる" }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.locator("dialog[open]")).toHaveCount(dialogs);
  await expect(page.locator("dialog[open]:focus-within")).toHaveCount(1);
}

test.describe("ダイアログを開いている時の通知", () => {
  test.beforeAll(async ({ browser }) => {
    await setupTestList(browser, LIST_NAME);
  });
  test.afterAll(async ({ browser }) => {
    await cleanupTestList(browser, LIST_NAME);
  });

  test("タスクの編集の保存に失敗した通知を、入力を保ったまま閉じられる", async ({
    page,
  }) => {
    const title = uniqueTestName("編集");
    await openList(page);
    const row = await addTask(page, title);
    await failRequests(page, "tasks.update");
    await row.getByTestId("task-edit-btn").click();
    const text = page
      .getByRole("dialog", { name: "タスクの編集" })
      .locator("#edit-text");
    await text.fill(`${title}の変更`);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await failByPressing(page, page.getByTestId("task-edit-save-close-btn"));
      await expectUsable(page, 1);
      await expect(text).toHaveValue(`${title}の変更`);
    }

    await page.setViewportSize({ width: 393, height: 420 });
    await text.press("Control+s");
    const close = page.getByRole("button", { name: "エラー通知を閉じる" });
    await expect(close).toBeVisible();
    const save = page.getByTestId("task-edit-save-close-btn");
    await save.scrollIntoViewIfNeeded();
    const scrolled = await requireBoundingBox(save);
    await close.click();
    await expect(text).toBeFocused();
    const restored = await requireBoundingBox(save);
    expect(Math.abs(restored.y - scrolled.y)).toBeLessThanOrEqual(1);
  });

  test("定期TODOの保存に失敗した通知を、入力を保ったまま閉じられる", async ({
    page,
  }) => {
    await openList(page);
    await openSchedules(page);
    await failRequests(page, "schedules.create");
    await page.getByTestId("schedule-add-btn").click();
    const title = page.getByTestId("schedule-title-input");
    await title.fill("保存できない予定");
    await page
      .getByTestId("recur-weekday-group")
      .getByRole("button")
      .first()
      .click();
    const dialogs = await page.locator("dialog[open]").count();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await failByPressing(page, page.getByTestId("recur-submit-btn"));
      await expectUsable(page, dialogs);
      await expect(title).toHaveValue("保存できない予定");
    }
  });

  test("タイマー完了の通知が、ダイアログを重ねて開き閉めした後も残り、閉じられる", async ({
    page,
    context,
  }) => {
    const timer = uniqueTestName("重ねる");
    await Promise.all([
      page.goto("/timers"),
      page.waitForResponse((response) => response.url().includes("/api/trpc")),
    ]);
    await page.getByTestId("timer-add-btn").click();
    await page.getByTestId("timer-name-input").fill(timer);
    await page.getByTestId("timer-base-time-input").fill("00:00:03");
    await page.getByTestId("timer-ring-seconds-input").fill("1");
    await page.getByTestId("timer-submit-btn").click();
    const card = page.getByTestId("timer-card").filter({ hasText: timer });
    try {
      await expect(card).toBeVisible();
      await openList(page);
      await openSchedules(page);
      await page.getByTestId("schedule-add-btn").click();
      await page.getByTestId("schedule-title-input").fill("重ねる予定");
      await page
        .getByTestId("recur-weekday-group")
        .getByRole("button")
        .first()
        .click();
      await page.getByTestId("recur-submit-btn").click();
      await page.getByTestId("schedule-delete-btn").click();
      await expect(page.locator("dialog[open]")).toHaveCount(2);
      const otherTab = await context.newPage();
      await otherTab.goto("/timers");
      const started = waitForSuccessfulMutationResponse(
        otherTab,
        "timers.start",
      );
      await otherTab
        .getByTestId("timer-card")
        .filter({ hasText: timer })
        .getByTestId("timer-start-btn")
        .click();
      await started;
      await otherTab.close();
      const alarm = page.getByRole("link", { name: `${timer} 完了` });
      await expect(alarm).toBeVisible({ timeout: 10_000 });
      expect(await spokenText(page)).toContain(`${timer} 完了`);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      await expect(alarm).toBeVisible();
      expect(await spokenText(page)).toContain(`${timer} 完了`);
      await page
        .getByRole("button", { name: "タイマー完了の通知を閉じる" })
        .click();
      await expect(alarm).toHaveCount(0);
      await expect(page.locator("dialog[open]:focus-within")).toHaveCount(1);
    } finally {
      await page.goto("/timers");
      await card.getByTestId("timer-delete-btn").click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "削除" })
        .click();
      await expect(card).toHaveCount(0);
    }
  });
});
