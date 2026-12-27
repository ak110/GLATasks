import {
  addTask,
  cleanupTestList,
  requireBoundingBox,
  setupTestList,
  toggleTaskAndWaitForUpdate,
  uniqueTestName,
  waitForSuccessfulMutationResponse,
} from "./helpers/common";
import { dragTaskAfter } from "./helpers/task-page";
import { expect, test } from "@playwright/test";

for (const width of [320, 1280]) {
  test(`幅${width}で題名だけの行も2行分の高さを保ち、行の操作ができる`, async ({
    page,
    browser,
  }) => {
    const listName = `行の高さ_${uniqueTestName("e2e")}`;
    await setupTestList(browser, listName);
    try {
      await page.goto("/");
      await page
        .getByTestId("list-select-btn")
        .filter({ hasText: listName })
        .click();
      const form = page.getByTestId("task-add-form");
      await expect(form).toBeVisible();
      await page.setViewportSize({ width, height: 800 });

      await addTask(page, "題名だけ");
      await form.locator("textarea").click();
      await form.locator('input[type="file"]').setInputFiles({
        name: "memo.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("添付"),
      });
      await form.getByTestId("tag-editor-input").fill("週次");
      await form.getByTestId("tag-editor-input").press("Enter");
      const notes = Array.from({ length: 8 }, (_, i) => `${i + 1}行目`);
      const long = await addTask(page, ["長い本文", ...notes].join("\n"), {
        todo: true,
      });
      const short = page
        .getByTestId("task-item")
        .filter({ hasText: "題名だけ" });

      await expect(long.getByTestId("task-kind-todo")).toBeVisible();
      await expect(long.getByTestId("task-tags")).toHaveText("週次");
      await expect(long.getByTestId("task-attachment-icon")).toBeVisible();

      await page.setViewportSize({ width, height: 180 });
      await form.locator("textarea").focus();
      await expect(form.locator("textarea")).toBeInViewport();
      for (const row of [long, short]) {
        const button = row.getByTestId("task-edit-btn");
        await button.focus();
        await expect(button).toBeInViewport({ ratio: 1 });
      }
      await page.setViewportSize({ width, height: 800 });

      const lineHeight = 24;
      const rowMaxHeight = 4 * lineHeight;
      const shortText = await requireBoundingBox(
        short.getByTestId("task-text"),
      );
      expect(shortText.height).toBeGreaterThanOrEqual(2 * lineHeight);
      expect((await requireBoundingBox(short)).height).toBeLessThan(
        rowMaxHeight,
      );

      const edit = await requireBoundingBox(long.getByTestId("task-edit-btn"));
      const copy = await requireBoundingBox(long.getByTestId("task-copy-btn"));
      const expand = await requireBoundingBox(
        long.getByRole("button", { name: "notesを展開" }),
      );
      expect(copy.y).toBeGreaterThanOrEqual(edit.y + edit.height);
      expect(expand.y).toBeGreaterThanOrEqual(copy.y + copy.height);
      const longText = await requireBoundingBox(long.getByTestId("task-text"));
      const handle = await requireBoundingBox(
        long.getByTestId("task-drag-handle"),
      );
      const columnGap = 12;
      expect(handle.x - (longText.x + longText.width)).toBeLessThanOrEqual(
        edit.width + 2 * columnGap + 1,
      );

      const list = page.getByTestId("task-list-scroll");
      expect(
        await list.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(0);

      const collapsed = await requireBoundingBox(long);
      await long.getByRole("button", { name: "notesを展開" }).click();
      expect((await requireBoundingBox(long)).height).toBeGreaterThan(
        collapsed.height,
      );
      await long.getByRole("button", { name: "notesを折りたたむ" }).click();

      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"]);
      await short.getByTestId("task-copy-btn").click();
      await short.getByTestId("task-copy-title").click();
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe("題名だけ");

      await dragTaskAfter(page, "長い本文", "題名だけ");
      await expect(page.getByTestId("task-item").last()).toContainText(
        "長い本文",
      );

      await page.setViewportSize({ width, height: 420 });
      const last = page.getByTestId("task-item").last();
      await last.getByTestId("task-copy-btn").scrollIntoViewIfNeeded();
      await last.getByTestId("task-copy-btn").click();
      await expect(last.getByTestId("task-copy-notes")).toBeInViewport({
        ratio: 1,
      });
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width, height: 800 });

      const checkbox = short.getByRole("checkbox");
      await toggleTaskAndWaitForUpdate(page, checkbox);
      await toggleTaskAndWaitForUpdate(page, checkbox);

      await short.getByTestId("task-edit-btn").click();
      await page.locator("#edit-text").fill("題名を変更");
      const updated = waitForSuccessfulMutationResponse(page, "tasks.update");
      await page.getByTestId("task-edit-save-btn").click();
      await updated;
      await expect(
        page.getByTestId("task-item").filter({ hasText: "題名を変更" }),
      ).toBeVisible();
    } finally {
      await cleanupTestList(browser, listName);
    }
  });
}
