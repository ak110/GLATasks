import { expect, test } from "@playwright/test";
import { COPY_FAILED_TEXT, failClipboardWrite } from "./helpers/common";
import {
  fillAndStopTyping,
  getState,
  openStubbedPage,
} from "./helpers/translate-page";

test.describe("translate mobile", () => {
  test("狭い画面で入力欄を1列に並べて主要操作へ到達できる", async ({
    page,
  }) => {
    await openStubbedPage(page);
    const source = page.getByTestId("translate-source-input");
    const target = page.getByTestId("translate-target-output");
    const sourceBox = await source.boundingBox();
    const targetBox = await target.boundingBox();
    expect(sourceBox).not.toBeNull();
    expect(targetBox).not.toBeNull();
    if (!sourceBox || !targetBox) return;
    expect(targetBox.y).toBeGreaterThan(sourceBox.y + sourceBox.height - 1);
    expect(sourceBox.height).toBeGreaterThanOrEqual(256);
    expect(targetBox.height).toBeGreaterThanOrEqual(256);

    await fillAndStopTyping(source, "こんにちは");
    await expect(target).toHaveValue("[ja>en] こんにちは", { timeout: 5000 });
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByTestId("translate-copy-btn").click();
    await expect(page.getByTestId("translate-status")).toContainText(
      "訳文をコピーしました",
    );
    await failClipboardWrite(page);
    const failure = page.getByTestId("translate-failure");
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.getByTestId("translate-copy-btn").click({ timeout: 4000 });
      await expect(failure).toContainText(COPY_FAILED_TEXT);
    }
    await expect(failure).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("translate-status")).not.toContainText(
      "訳文をコピーしました",
    );
  });

  test("狭い画面でも準備と状態表示を操作できる", async ({ page }) => {
    await openStubbedPage(page, {
      detectorAvailability: "downloadable",
      translatorAvailability: "downloadable",
    });
    await fillAndStopTyping(
      page.getByTestId("translate-source-input"),
      "こんにちは",
    );
    await expect(page.getByTestId("translate-status")).toContainText(
      "準備が必要です",
    );
    await page.getByTestId("translate-prepare-btn").click();
    await expect(page.getByTestId("translate-target-output")).toHaveValue(
      "[ja>en] こんにちは",
      { timeout: 5000 },
    );
    expect((await getState(page)).translatorCreateCount).toBe(1);
  });

  const SIZES = [
    { width: 1093, height: 480 },
    { width: 393, height: 800 },
    { width: 320, height: 640 },
    { width: 320, height: 256 },
  ];

  test("狭い画面や低い画面で翻訳に失敗しても、スクロールせずに失敗の文が見える", async ({
    page,
  }) => {
    await openStubbedPage(page, {
      translatorCreateError: "translator creation failed",
    });
    const source = page.getByTestId("translate-source-input");
    const failure = page.getByTestId("translate-failure");
    for (const [index, size] of SIZES.entries()) {
      await page.setViewportSize(size);
      await fillAndStopTyping(source, `こんにちは${index}`);
      await expect(failure).toContainText("translator creation failed");
      await expect(failure).toBeInViewport({ ratio: 1 });
    }
  });

  test("狭い画面や低い画面でモデルの準備に失敗しても、失敗の文と準備のボタンが見え、Tabで移った欄が隠れない", async ({
    page,
  }) => {
    await openStubbedPage(page, {
      translatorAvailability: "downloadable",
      translatorCreateError: "translator creation failed",
    });
    const source = page.getByTestId("translate-source-input");
    const failure = page.getByTestId("translate-failure");
    const prepare = page.getByTestId("translate-prepare-btn");
    for (const [index, size] of SIZES.entries()) {
      await page.setViewportSize(size);
      await fillAndStopTyping(source, `こんにちは${index}`);
      await prepare.click();
      await expect(failure).toContainText("translator creation failed");
      await expect(failure).toBeInViewport({ ratio: 1 });
      await expect(prepare).toBeInViewport({ ratio: 0.9 });

      await page.getByTestId("translate-foreign-input").click();
      for (const field of ["engine-select", "source-input", "target-output"]) {
        await page.keyboard.press("Tab");
        const focused = page.getByTestId(`translate-${field}`);
        await expect(focused).toBeFocused();
        await expect(focused).toBeInViewport({ ratio: 0.1 });
      }
      await expect(failure).toBeInViewport({ ratio: 1 });
    }
  });
});
