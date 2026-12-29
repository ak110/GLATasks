import { expect, test } from "@playwright/test";
import {
  COPY_FAILED_TEXT,
  failClipboardWrite,
  requireBoundingBox,
} from "./helpers/common";
import { expectGroupsReadable } from "./helpers/grouping";
import {
  expectStubbedPageReady,
  fillAndStopTyping,
  getState,
  installAiStubs,
  openStubbedPage,
  openUnsupportedPage,
  prepareTranslator,
  releaseAvailability,
  releaseTranslatorCreate,
  translateAutomatically,
} from "./helpers/translate-page";

test.describe("translate", () => {
  test("ブラウザ内蔵AIに非対応の環境では入力を無効にする", async ({ page }) => {
    await openUnsupportedPage(page);
    await expect(page.getByTestId("translate-source-input")).toBeDisabled();
    await expect(page.getByTestId("translate-failure")).toContainText(
      "ブラウザ内蔵の翻訳機能に対応していません",
    );
  });

  test("対応の確認中は待機のアイコンだけを示し、非対応と誤って通知しない", async ({
    page,
  }) => {
    await installAiStubs(page, { blockAvailability: true });
    await page.goto("/translate");
    await expect(page.getByTestId("busy-indicator")).toBeVisible();
    await expect(page.getByTestId("translate-status")).toHaveText("");
    await releaseAvailability(page);
    await expectStubbedPageReady(page);
    await expect(page.getByTestId("busy-indicator")).toHaveCount(0);
    await expect(page.getByTestId("translate-status")).toHaveText("");
    await expect(page.getByTestId("translate-source-input")).toBeEnabled();
  });

  test.describe("スタブを注入した環境", () => {
    test("availableのTranslator APIは入力停止後に自動翻訳する", async ({
      page,
    }) => {
      await openStubbedPage(page);
      await translateAutomatically(page, "こんにちは", "[ja>en] こんにちは");
      const state = await getState(page);
      expect(state.detectorCreateCount).toBe(1);
      expect(state.translatorCreateCount).toBe(1);
      expect(state.detectorCreateActivationIds).toEqual([0]);
      expect(state.translatorCreateActivationIds).toEqual([0]);
    });

    test("detector downloadable時は方向を選択した1クリックで翻訳する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "downloadable",
        translatorAvailability: "downloadable",
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      const directionSelect = page.getByTestId("translate-direction-select");
      await expect(directionSelect).toBeVisible({ timeout: 5000 });
      await expect(directionSelect.locator("option")).toHaveCount(2);
      await directionSelect.selectOption("1");
      await expect(directionSelect.locator("option:checked")).toHaveText(
        "相手言語 → 母語",
      );
      await expect(page.getByTestId("translate-direction-status")).toHaveCount(
        0,
      );
      await expect(page.getByTestId("translate-prepare-btn")).toHaveText(
        "モデルを準備する",
      );
      await expect(page.getByTestId("translate-status")).toHaveText(
        "準備が必要です",
      );
      await page.getByTestId("translate-prepare-btn").click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[en>ja] こんにちは",
        { timeout: 5000 },
      );
      const state = await getState(page);
      expect(state.detectorCreateCount).toBe(0);
      expect(state.translatorCreateCount).toBe(1);
      expect(state.translatorCreatePairs).toEqual(["en>ja"]);
      expect(state.translatorCreateActivationIds[0]).toBeGreaterThan(0);
      await expect(directionSelect.locator("option:checked")).toHaveText(
        "相手言語 → 母語",
      );
      await expect(page.getByTestId("translate-direction-status")).toHaveCount(
        0,
      );

      await expect(directionSelect).toBeVisible();
      await expect(directionSelect).toBeFocused();
      const directionBox = await directionSelect.boundingBox();
      await directionSelect.selectOption("0");
      await page.clock.fastForward(600);
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(prepareButton).toBeVisible();
      const output = page.getByTestId("translate-target-output");
      await expect(output).toHaveValue("");
      expect(await directionSelect.boundingBox()).toEqual(directionBox);

      await directionSelect.press("ArrowDown");
      await page.clock.fastForward(600);
      await expect(output).toHaveValue("[en>ja] こんにちは");
      await expect(directionSelect.locator("option:checked")).toHaveText(
        "相手言語 → 母語",
      );
      await expect(prepareButton).toHaveCount(0);
      expect((await getState(page)).translatorCreatePairs).toEqual(["en>ja"]);

      await directionSelect.selectOption("0");
      await page.clock.fastForward(600);
      await expect(prepareButton).toBeVisible();
      await prepareButton.click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] こんにちは",
        { timeout: 5000 },
      );
      await expect(directionSelect.locator("option:checked")).toHaveText(
        "母語 → 相手言語",
      );
      await expect(page.getByTestId("translate-direction-status")).toHaveCount(
        0,
      );
      const switchedState = await getState(page);
      expect(switchedState.detectorCreateCount).toBe(0);
      expect(switchedState.translatorCreateCount).toBe(2);
      expect(switchedState.translatorCreatePairs).toEqual(["en>ja", "ja>en"]);
    });

    test("選べる方向が1つの時は、準備前は準備ボタン、準備後は方向の表示だけで方向を示す", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "downloadable",
        translatorAvailabilityByDirection: {
          nativeToForeign: "downloadable",
          foreignToNative: "unavailable",
        },
        blockTranslatorCreate: true,
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(prepareButton).toHaveText(
        "モデルを準備する（母語 → 相手言語）",
        { timeout: 5000 },
      );
      await expect(page.getByTestId("translate-status")).toHaveText(
        "準備が必要です",
      );
      await expect(page.getByTestId("translate-direction-select")).toHaveCount(
        0,
      );
      await expect(page.getByTestId("translate-direction-status")).toHaveCount(
        0,
      );

      await prepareButton.press("Enter");
      await expect(prepareButton).toBeDisabled();
      await expect(prepareButton).toBeFocused();
      await expect(prepareButton).toContainText("母語 → 相手言語");
      await expect(page.getByTestId("translate-direction-status")).toHaveCount(
        0,
      );
      await releaseTranslatorCreate(page);
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] こんにちは",
        { timeout: 5000 },
      );
      await expect(page.getByTestId("translate-target-output")).toBeFocused();
      await expect(page.getByTestId("translate-direction-status")).toHaveText(
        "母語 → 相手言語",
      );
      await expect(prepareButton).toHaveCount(0);
      await expect(page.getByTestId("translate-direction-select")).toHaveCount(
        0,
      );
    });

    test("detector available時はTranslator準備後も次の入力を自動検出する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        detectorLanguages: ["ja", "ja", "en"],
        translatorAvailabilityByDirection: {
          nativeToForeign: "downloadable",
          foreignToNative: "available",
        },
        includePrompt: false,
      });

      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      await expect(page.getByTestId("translate-prepare-btn")).toBeVisible({
        timeout: 5000,
      });
      await expect(page.getByTestId("translate-direction-select")).toHaveCount(
        0,
      );
      await page.getByTestId("translate-prepare-btn").click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] こんにちは",
        { timeout: 5000 },
      );

      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "hello",
      );
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[en>ja] hello",
        { timeout: 5000 },
      );
      await expect(page.getByTestId("translate-direction-select")).toHaveCount(
        0,
      );
      const state = await getState(page);
      expect(state.detectorCreateCount).toBe(1);
      expect(state.translatorCreatePairs).toEqual(["ja>en", "en>ja"]);
    });

    test("段落を空行で分割し単一改行と訳文間の空行を保持する", async ({
      page,
    }) => {
      await openStubbedPage(page);
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "  一つ目の行\r\n二つ目の行\r\n \r\n\t\r\n  二つ目の段落  \n\n\n  三つ目の行\r\n最後の行  ",
      );
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] 一つ目の行\n二つ目の行\n\n[ja>en] 二つ目の段落\n\n[ja>en] 三つ目の行\n最後の行",
        { timeout: 5000 },
      );
      const state = await getState(page);
      expect(state.translationInputs).toEqual([
        "一つ目の行\n二つ目の行",
        "二つ目の段落",
        "三つ目の行\n最後の行",
      ]);
    });

    test("段落途中の準備後に後続方向から再開する", async ({ page }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        detectorLanguages: ["ja", "en", "en", "en"],
        translatorAvailabilityByDirection: {
          nativeToForeign: "available",
          foreignToNative: "downloadable",
        },
        includePrompt: false,
      });

      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "最初の段落\n\n後続の段落\n\n最後の段落",
      );
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(prepareButton).toBeVisible({ timeout: 5000 });
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] 最初の段落",
      );
      await prepareButton.click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] 最初の段落\n\n[en>ja] 後続の段落\n\n[en>ja] 最後の段落",
        { timeout: 5000 },
      );
      await expect(prepareButton).toHaveCount(0);
      const state = await getState(page);
      expect(state.translationInputs).toEqual([
        "最初の段落",
        "後続の段落",
        "最後の段落",
      ]);
      expect(state.translatorCreatePairs).toEqual(["ja>en", "en>ja"]);
    });

    test("段落途中の利用不可で完了済み訳文を保持する", async ({ page }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        detectorLanguages: ["ja", "en", "en"],
        translatorAvailabilityByDirection: {
          nativeToForeign: "available",
          foreignToNative: "unavailable",
        },
        includePrompt: false,
      });

      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "最初の段落\n\n利用できない段落\n\n未開始の段落",
      );
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] 最初の段落",
        { timeout: 5000 },
      );
      await expect(page.getByTestId("translate-failure")).toContainText(
        "この言語ペア",
      );
      const state = await getState(page);
      expect(state.translationInputs).toEqual(["最初の段落"]);
    });

    test("段落途中の例外で受信済み訳文を保持し、コピー後も翻訳失敗を示す", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        detectorLanguages: ["ja", "en", "en"],
        translatorAvailabilityByDirection: {
          nativeToForeign: "available",
          foreignToNative: "available",
        },
        includePrompt: false,
      });
      await page.evaluate(() => {
        type TranslatorPrototype = {
          prototype: {
            translateStreaming: (
              this: { sourceLanguage: string; targetLanguage: string },
              input: string,
              options?: { signal?: AbortSignal },
            ) => ReadableStream<string>;
          };
        };
        const translator =
          globalThis.Translator as unknown as TranslatorPrototype;
        const originalTranslateStreaming =
          translator.prototype.translateStreaming;
        const state = (
          globalThis as typeof globalThis & {
            __translateTestState: { translationInputs: string[] };
          }
        ).__translateTestState;
        translator.prototype.translateStreaming = function (
          this: { sourceLanguage: string; targetLanguage: string },
          input: string,
          options?: { signal?: AbortSignal },
        ) {
          if (input !== "途中で失敗") {
            return originalTranslateStreaming.call(this, input, options);
          }
          state.translationInputs.push(input);
          const prefix = `[${this.sourceLanguage}>${this.targetLanguage}] `;
          let pullCount = 0;
          return new ReadableStream<string>({
            pull(controller) {
              if (pullCount === 0) {
                pullCount += 1;
                controller.enqueue(prefix);
                return;
              }
              if (pullCount === 1) {
                pullCount += 1;
                controller.enqueue("途中まで");
                return;
              }
              controller.error(new Error("段落翻訳失敗"));
            },
          });
        };
      });

      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "最初の段落\n\n途中で失敗\n\n未開始の段落",
      );
      const partial = "[ja>en] 最初の段落\n\n[en>ja] 途中まで";
      const output = page.getByTestId("translate-target-output");
      const failure = page.getByTestId("translate-failure");
      await expect(output).toHaveValue(partial, { timeout: 5000 });
      await expect(failure).toContainText("段落翻訳失敗");
      const state = await getState(page);
      expect(state.translationInputs).toEqual(["最初の段落", "途中で失敗"]);

      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"]);
      const copy = page.getByTestId("translate-copy-btn");
      await copy.press("Enter");
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(partial);
      await expect(failure).toBeVisible();
      await expect(failure).toContainText("段落翻訳失敗");

      await failClipboardWrite(page);
      await copy.click();
      await expect(failure).toContainText(COPY_FAILED_TEXT);
      await expect(failure).toBeVisible();
      await expect(failure).toContainText("段落翻訳失敗");
      await expect(output).toHaveValue(partial);
      await expectGroupsReadable(page, "途中までの訳文のコピー失敗");

      await translateAutomatically(page, "hello", "[en>ja] hello");
      await expect(failure).toHaveCount(0);
    });

    test("downloadingのTranslator APIは自動経路で翻訳する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "downloading",
        translatorAvailability: "downloading",
      });
      await translateAutomatically(page, "こんにちは", "[ja>en] こんにちは");
      const state = await getState(page);
      expect(state.detectorCreateCount).toBe(1);
      expect(state.translatorCreateCount).toBe(1);
      expect(state.detectorCreateActivationIds).toEqual([0]);
      expect(state.translatorCreateActivationIds).toEqual([0]);
    });

    test("母語以外の文章を母語へ自動翻訳する", async ({ page }) => {
      await openStubbedPage(page, { detectorLanguage: "en" });
      await translateAutomatically(page, "hello", "[en>ja] hello");
    });

    test("言語設定を保存して再訪時に復元する", async ({ page }) => {
      await openStubbedPage(page);
      await fillAndStopTyping(
        page.getByTestId("translate-foreign-input"),
        "フランス語",
      );
      await page.reload();
      await expect(page.getByTestId("translate-foreign-input")).toHaveValue(
        "フランス語",
      );
    });

    test("言語を書き換えてもPrompt APIの選択を保ち、再訪後も自動実行する", async ({
      page,
    }) => {
      await openStubbedPage(page);
      const engineSelect = page.getByTestId("translate-engine-select");
      await engineSelect.selectOption("prompt");
      const source = page.getByTestId("translate-source-input");
      for (const [field, language, width] of [
        ["translate-native-input", "de", 1280],
        ["translate-foreign-input", "fr", 320],
      ] as const) {
        await page.setViewportSize({ width, height: 800 });
        const top = (await requireBoundingBox(source)).y;
        const input = page.getByTestId(field);
        await input.clear();
        await expect(engineSelect).toHaveCount(0);
        expect((await requireBoundingBox(source)).y).toBe(top);
        await input.fill(language);
        await expect(engineSelect).toHaveValue("prompt");
        expect((await requireBoundingBox(source)).y).toBe(top);
      }
      await page.reload();
      await expect(engineSelect).toHaveValue("prompt");
      await translateAutomatically(page, "hello", "[prompt] hello");
      await expect
        .poll(async () => (await getState(page)).promptCreateCount)
        .toBe(1);
      await engineSelect.selectOption("translator");
      await page.reload();
      await expect(engineSelect).toHaveValue("translator");
    });

    test("準備中の原文変更後は最新の原文を1回の準備で翻訳する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "downloadable",
        translatorAvailability: "downloadable",
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "最初",
      );
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(prepareButton).toBeVisible();
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "変更後",
      );
      await expect(prepareButton).toBeEnabled({ timeout: 5000 });
      await prepareButton.click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] 変更後",
        { timeout: 5000 },
      );
    });

    test("準備中の言語設定変更後は最新の翻訳先を使う", async ({ page }) => {
      await openStubbedPage(page, {
        detectorAvailability: "downloadable",
        translatorAvailability: "downloadable",
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(
        page
          .getByTestId("translate-direction-select")
          .locator("option:checked"),
      ).toHaveText("母語 → 相手言語");
      await expect(prepareButton).toHaveText("モデルを準備する");
      await fillAndStopTyping(
        page.getByTestId("translate-foreign-input"),
        "フランス語",
      );
      await expect(prepareButton).toBeEnabled({ timeout: 5000 });
      await prepareButton.click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>fr] こんにちは",
        { timeout: 5000 },
      );
    });

    test("Prompt APIだけが利用可能でも選択状態を表示する", async ({ page }) => {
      await openStubbedPage(page, {
        includeTranslator: false,
        includePrompt: true,
      });
      await expect(page.getByTestId("translate-engine-select")).toHaveValue(
        "prompt",
      );
      await expect(
        page.getByTestId("translate-engine-select").locator("option"),
      ).toHaveText(["Prompt API"]);
      await translateAutomatically(page, "hello", "[prompt] hello");
    });

    test("downloadableのPrompt APIは準備ボタン1回で実行する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        includeTranslator: false,
        includePrompt: true,
        promptAvailability: "downloadable",
      });
      await prepareTranslator(page, "hello", "[prompt] hello");
      const state = await getState(page);
      expect(state.promptCreateCount).toBe(1);
      expect(state.promptCreateActivationIds[0]).toBeGreaterThan(0);
    });

    test("Promptセッションを実行ごとに分離する", async ({ page }) => {
      await openStubbedPage(page);
      await page.getByTestId("translate-engine-select").selectOption("prompt");
      await translateAutomatically(page, "最初の文章", "[prompt] 最初の文章");
      await translateAutomatically(page, "次の文章", "[prompt] 次の文章");
      const state = await getState(page);
      expect(state.promptCloneCount).toBe(2);
      expect(state.promptDestroyCount).toBe(2);
      expect(state.promptInputs).toEqual(["最初の文章", "次の文章"]);
    });

    test("前回の翻訳をAbortSignalで中断する", async ({ page }) => {
      await openStubbedPage(page, { blockFirstTranslation: true });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "最初の文章",
      );
      await expect
        .poll(async () => (await getState(page)).translationInputs.length)
        .toBe(1);
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "次の文章",
      );
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] 次の文章",
        { timeout: 5000 },
      );
      const state = await getState(page);
      expect(state.firstTranslationAborted).toBe(true);
      expect(state.translationInputs).toContain("次の文章");
    });

    test("Prompt API非対応の言語設定ではPromptを隠す", async ({ page }) => {
      await openStubbedPage(page);
      const availabilityCount = (await getState(page)).promptAvailabilityCount;
      for (const [foreignLanguage, status] of [
        ["中国語", "en・ja・es・de・fr"],
        ["存在しない言語", "言語タグ（en・fr）"],
      ] as const) {
        await fillAndStopTyping(
          page.getByTestId("translate-foreign-input"),
          foreignLanguage,
        );
        await expect(page.getByTestId("translate-engine-select")).toHaveCount(
          0,
        );
        await expect(page.getByTestId("translate-status")).toContainText(
          status,
        );
      }
      const state = await getState(page);
      expect(state.promptAvailabilityCount).toBe(availabilityCount);
      expect(state.promptCreateCount).toBe(0);
    });

    test("対応外のTranslator言語ペアをエラー表示する", async ({ page }) => {
      await openStubbedPage(page, { translatorAvailability: "unavailable" });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      await expect(page.getByTestId("translate-failure")).toContainText(
        "この言語ペア",
        { timeout: 5000 },
      );
      expect((await getState(page)).translatorCreateCount).toBe(0);
    });

    test("Translatorの作成失敗を利用者向け状態へ表示する", async ({ page }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        translatorAvailability: "downloadable",
        translatorCreateError: "translator creation failed",
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      await page.getByTestId("translate-prepare-btn").click();
      await expect(page.getByTestId("translate-failure")).toContainText(
        "translator creation failed",
      );
    });

    test("準備が完了しない場合は翻訳先の変更で中断し再操作で翻訳する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        translatorAvailability: "downloadable",
        blockTranslatorCreate: true,
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(prepareButton).toBeVisible({ timeout: 5000 });
      await prepareButton.click();
      await expect
        .poll(async () => (await getState(page)).translatorCreateCount)
        .toBe(1);

      await fillAndStopTyping(
        page.getByTestId("translate-foreign-input"),
        "フランス語",
      );
      await expect(prepareButton).toBeEnabled({ timeout: 5000 });
      await prepareButton.click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>fr] こんにちは",
        { timeout: 5000 },
      );
      const state = await getState(page);
      expect(state.translatorCreateCount).toBe(2);
      expect(state.translatorCreatePairs).toEqual(["ja>en", "ja>fr"]);
    });

    test("検出器の準備が完了しない場合は母語の変更で復帰する", async ({
      page,
    }) => {
      await openStubbedPage(page, {
        blockDetectorCreate: true,
        detectorLanguage: "fr",
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "bonjour",
      );
      await expect
        .poll(async () => (await getState(page)).detectorCreateBlocked)
        .toBe(true);

      await fillAndStopTyping(
        page.getByTestId("translate-native-input"),
        "フランス語",
      );
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[fr>en] bonjour",
        { timeout: 5000 },
      );
      expect((await getState(page)).detectorCreateCount).toBe(2);
      await expect(page.getByTestId("translate-failure")).toHaveCount(0);
    });

    test("検出器の準備が完了しない場合は相手言語の変更で復帰する", async ({
      page,
    }) => {
      await openStubbedPage(page, { blockDetectorCreate: true });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      await expect
        .poll(async () => (await getState(page)).detectorCreateBlocked)
        .toBe(true);

      await fillAndStopTyping(
        page.getByTestId("translate-foreign-input"),
        "フランス語",
      );
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>fr] こんにちは",
        { timeout: 5000 },
      );
      expect((await getState(page)).detectorCreateCount).toBe(2);
      await expect(page.getByTestId("translate-failure")).toHaveCount(0);
    });

    test("検出器の準備が完了しない場合はエンジンの変更で復帰する", async ({
      page,
    }) => {
      await openStubbedPage(page, { blockDetectorCreate: true });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      await expect
        .poll(async () => (await getState(page)).detectorCreateBlocked)
        .toBe(true);

      await page.getByTestId("translate-engine-select").selectOption("prompt");
      await page.clock.fastForward(600);
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[prompt] こんにちは",
        { timeout: 5000 },
      );
      expect((await getState(page)).promptCreateCount).toBe(1);
      await expect(page.getByTestId("translate-failure")).toHaveCount(0);
    });

    test("準備中の原文変更では同じモデル作成を継続する", async ({ page }) => {
      await openStubbedPage(page, {
        detectorAvailability: "available",
        translatorAvailability: "downloadable",
        blockTranslatorCreate: true,
      });
      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは",
      );
      const prepareButton = page.getByTestId("translate-prepare-btn");
      await expect(prepareButton).toBeVisible({ timeout: 5000 });
      await prepareButton.click();
      await expect
        .poll(async () => (await getState(page)).translatorCreateCount)
        .toBe(1);

      await fillAndStopTyping(
        page.getByTestId("translate-source-input"),
        "こんにちは、世界",
      );
      await expect(page.getByTestId("translate-status")).toContainText(
        "準備が必要です",
        { timeout: 5000 },
      );
      await expect(prepareButton).toBeDisabled();
      expect((await getState(page)).translatorCreateCount).toBe(1);

      await releaseTranslatorCreate(page);
      await expect(prepareButton).toBeEnabled({ timeout: 5000 });
      await prepareButton.click();
      await expect(page.getByTestId("translate-target-output")).toHaveValue(
        "[ja>en] こんにちは、世界",
        { timeout: 5000 },
      );
      expect((await getState(page)).translatorCreateCount).toBe(1);
    });

    test("Prompt APIへ設定外の対応言語を入力言語として宣言する", async ({
      page,
    }) => {
      await openStubbedPage(page);
      await page.getByTestId("translate-engine-select").selectOption("prompt");
      await translateAutomatically(page, "hola", "[prompt] hola");
      const state = await getState(page);
      expect(state.promptExpectedInputs.at(-1)).toEqual([
        "en",
        "ja",
        "es",
        "de",
        "fr",
      ]);
    });
  });

  test("desktopでは両欄をそろえて広い残余領域を使う", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openStubbedPage(page);
    const grid = page.getByTestId("translate-editor-grid");
    const source = page.getByTestId("translate-source-input");
    const target = page.getByTestId("translate-target-output");
    const gridBox = await grid.boundingBox();
    const sourceBox = await source.boundingBox();
    const targetBox = await target.boundingBox();
    expect(gridBox).not.toBeNull();
    expect(sourceBox).not.toBeNull();
    expect(targetBox).not.toBeNull();
    if (!gridBox || !sourceBox || !targetBox) return;
    expect(gridBox.width).toBeGreaterThan(1150);
    expect(Math.abs(sourceBox.y - targetBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(sourceBox.height - targetBox.height)).toBeLessThanOrEqual(
      1,
    );
    expect(sourceBox.height).toBeGreaterThan(400);
    expect(targetBox.y + targetBox.height).toBeLessThan(880);
  });
});
