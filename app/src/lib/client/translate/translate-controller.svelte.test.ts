import { flushSync } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as clipboard from "#lib/client/ui/clipboard.ts";
import * as client from "./translate-client.ts";
import { createTranslationController } from "./translate-controller.svelte.ts";

vi.mock("#lib/client/ui/clipboard.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof clipboard>()),
  copyToClipboard: vi.fn(),
}));

vi.mock("./translate-client.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof client>()),
  detectEngineAvailability: vi.fn(),
  prepareEngine: vi.fn(),
  runTranslation: vi.fn(),
}));

let controller: ReturnType<typeof createTranslationController>;
let cleanup: () => void;
const run = vi.mocked(client.runTranslation);
const prepare = vi.mocked(client.prepareEngine);
const copy = vi.mocked(clipboard.copyToClipboard);
const target = {
  kind: "translator",
  sourceText: "second",
  nativeLanguage: "ja",
  foreignLanguage: "en",
  sourceLanguage: "ja",
  targetLanguage: "en",
  direction: "native-to-foreign",
  availability: "downloadable",
  requiresDirectionChoice: true,
  requiresUserActivation: false,
} as const satisfies client.TranslationPreparationTarget;

function directionOf(value: client.TranslationPreparationTarget | undefined) {
  return value?.kind === "translator" ? value.direction : undefined;
}

async function debounce() {
  flushSync();
  await vi.advanceTimersByTimeAsync(600);
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(client.detectEngineAvailability).mockResolvedValue(["translator"]);
  cleanup = $effect.root(() => {
    controller = createTranslationController();
  });
  expect(controller.initialized).toBe(false);
  controller.initialize();
  flushSync();
  await Promise.resolve();
  flushSync();
  expect(controller.availabilityReady).toBe(true);
});

afterEach(() => {
  controller.destroy();
  cleanup();
  vi.useRealTimers();
});

it("途中で準備待ちになり、失敗から再試行して準備箇所から翻訳を再開する", async () => {
  run.mockImplementationOnce(async (...args) => {
    args[5]?.("訳文1");
    return { status: "translated" };
  });
  run.mockResolvedValueOnce({ status: "prepare", preparation: [target] });
  controller.handleSourceInput("first\n\nsecond");
  await debounce();
  expect(controller.pendingPreparation?.translationIndex).toBe(1);
  expect(controller.isPreparing).toBe(false);

  prepare.mockRejectedValueOnce(new Error("準備失敗"));
  await controller.handlePrepare();
  expect(controller.displayedStatus).toContain("準備失敗");
  expect(controller.pendingPreparation?.translationIndex).toBe(1);
  expect(controller.isPreparing).toBe(false);

  const ready =
    Promise.withResolvers<Awaited<ReturnType<typeof client.prepareEngine>>>();
  prepare.mockImplementationOnce((options) => {
    options.onProgress?.(0.25);
    return ready.promise;
  });
  const preparing = controller.handlePrepare();
  expect(controller.isPreparing).toBe(true);
  expect(controller.preparationProgress).toBe(25);
  run.mockImplementationOnce(async (...args) => {
    args[5]?.("訳文2");
    return { status: "translated" };
  });
  ready.resolve(undefined);
  await preparing;
  await debounce();
  expect(run.mock.lastCall?.[0]).toBe("second");
  expect(controller.targetText).toBe("訳文1\n\n訳文2");
  expect(controller.pendingPreparation).toBeUndefined();
  expect(controller.preparationProgress).toBeUndefined();
});

it.each(["source", "language", "destroy"] as const)(
  "準備中の %s 後は古い進捗や完了を反映しない",
  async (operation) => {
    run.mockResolvedValueOnce({ status: "prepare", preparation: [target] });
    controller.handleSourceInput("old");
    await debounce();
    const ready =
      Promise.withResolvers<Awaited<ReturnType<typeof client.prepareEngine>>>();
    prepare.mockReturnValueOnce(ready.promise);
    const preparing = controller.handlePrepare();
    if (operation === "source") controller.handleSourceInput("new");
    if (operation === "language") controller.handleForeignLanguageInput("fr");
    if (operation === "destroy") controller.destroy();
    prepare.mock.calls[0]?.[0].onProgress?.(0.9);
    expect(controller.preparationProgress).not.toBe(90);
    run.mockResolvedValue({ status: "translated" });
    await debounce();
    ready.resolve(undefined);
    await preparing;
    await debounce();
    expect(
      run.mock.calls.slice(1).map(([text, , foreign]) => [text, foreign]),
    ).toEqual(
      operation === "source"
        ? [["new", controller.foreignLanguage]]
        : operation === "language"
          ? [["old", "fr"]]
          : [],
    );
    expect(controller.pendingPreparation).toBeUndefined();
  },
);

it("対応の確認に失敗した時は、非対応と伝えずに画面の開き直しを案内する", async () => {
  vi.mocked(client.detectEngineAvailability).mockRejectedValueOnce(
    new TypeError("Failed to fetch"),
  );
  controller.handleForeignLanguageInput("fr");
  await debounce();
  expect(controller.availabilityReady).toBe(true);
  expect(controller.displayedStatus).toMatch(
    /^通信に失敗しました。.*画面を開き直してください$/,
  );
});

it("翻訳の通信失敗では、反映の確認を求めずに次の操作を伝える", async () => {
  run.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  controller.handleSourceInput("原文");
  await debounce();
  await vi.waitFor(() =>
    expect(controller.displayedStatus).toMatch(
      /^通信に失敗しました。.*原文を少し書き換える/,
    ),
  );
  expect(controller.displayedStatus).not.toContain("反映");
});

it("翻訳失敗の後にコピーが終わっても、翻訳失敗とコピー結果を両方示す", async () => {
  const result =
    Promise.withResolvers<Awaited<ReturnType<typeof client.runTranslation>>>();
  run.mockReturnValueOnce(result.promise);
  controller.handleSourceInput("原文");
  await debounce();
  run.mock.calls[0]?.[5]?.("途中まで");
  const write = Promise.withResolvers<boolean>();
  copy.mockReturnValueOnce(write.promise);
  const copying = controller.copyTranslation();
  result.reject(new Error("段落翻訳失敗"));
  await vi.waitFor(() => expect(controller.translationFailed).toBe(true));
  write.resolve(true);
  await copying;
  expect(controller.copyResult).toBe("success");
  expect(controller.translationFailed).toBe(true);
  expect(controller.displayedStatus).toContain("段落翻訳失敗");
});

it("訳文の続きが届くか同じ訳文で再翻訳したら、前のコピー完了を表示しない", async () => {
  const result =
    Promise.withResolvers<Awaited<ReturnType<typeof client.runTranslation>>>();
  run.mockReturnValueOnce(result.promise);
  controller.handleSourceInput("原文");
  await debounce();
  const chunk = run.mock.calls[0]?.[5];
  chunk?.("訳文");
  const first = Promise.withResolvers<boolean>();
  copy.mockReturnValueOnce(first.promise);
  const copying = controller.copyTranslation();
  chunk?.("です");
  first.resolve(true);
  await copying;
  expect(controller.copyResult).toBeUndefined();
  result.resolve({ status: "translated" });
  await debounce();

  const second = Promise.withResolvers<boolean>();
  copy.mockReturnValueOnce(second.promise);
  const recopying = controller.copyTranslation();
  run.mockImplementationOnce(async (...args) => {
    args[5]?.("訳文です");
    return { status: "translated" };
  });
  controller.handleSourceInput("別の原文");
  await debounce();
  second.resolve(true);
  await recopying;
  expect(controller.targetText).toBe("訳文です");
  expect(controller.copyResult).toBeUndefined();
  expect(copy.mock.calls).toEqual([["訳文"], ["訳文です"]]);
});

it("同じ原文を伝える入力イベントが続いても予約を取り消さない", async () => {
  run.mockResolvedValueOnce({ status: "translated" });
  controller.handleSourceInput("原文");
  flushSync();
  controller.handleSourceInput("原文");
  await debounce();
  expect(run).toHaveBeenCalledExactlyOnceWith(
    "原文",
    controller.nativeLanguage,
    controller.foreignLanguage,
    "translator",
    expect.any(AbortSignal),
    expect.any(Function),
    undefined,
  );
});

it("翻訳実行中に原文を変えると古いストリームと完了を無視する", async () => {
  const result =
    Promise.withResolvers<Awaited<ReturnType<typeof client.runTranslation>>>();
  run.mockReturnValueOnce(result.promise);
  controller.handleSourceInput("old");
  await debounce();
  controller.handleSourceInput("new");
  expect(run.mock.calls[0]?.[4]?.aborted).toBe(true);
  run.mock.calls[0]?.[5]?.("古い訳文");
  result.resolve({ status: "prepare", preparation: [target] });
  run.mockImplementationOnce(async (...args) => {
    args[5]?.("新しい訳文");
    return { status: "translated" };
  });
  await debounce();
  expect(controller.targetText).toBe("新しい訳文");
  expect(controller.pendingPreparation).toBeUndefined();
});

it("準備中に原文が逆方向へ変わっても、準備中の対象は準備中のモデルの方向を保つ", async () => {
  const reverse = {
    ...target,
    sourceLanguage: "en",
    targetLanguage: "ja",
    direction: "foreign-to-native",
  } as const satisfies client.TranslationPreparationTarget;
  run.mockResolvedValueOnce({ status: "prepare", preparation: [target] });
  controller.handleSourceInput("こんにちは");
  await debounce();
  expect(directionOf(controller.selectedPreparationTarget)).toBe(
    "native-to-foreign",
  );

  const ready =
    Promise.withResolvers<Awaited<ReturnType<typeof client.prepareEngine>>>();
  prepare.mockImplementationOnce((options) => {
    options.onProgress?.(0.37);
    return ready.promise;
  });
  const preparing = controller.handlePrepare();
  flushSync();
  expect(controller.preparationProgress).toBe(37);

  run.mockResolvedValueOnce({ status: "prepare", preparation: [reverse] });
  controller.handleSourceInput("hello");
  await debounce();
  expect(controller.isPreparing).toBe(true);
  expect(directionOf(controller.selectedPreparationTarget)).toBe(
    "foreign-to-native",
  );
  expect(directionOf(controller.preparingTarget)).toBe("native-to-foreign");
  expect(controller.preparationProgress).toBe(37);

  ready.resolve(undefined);
  await preparing;
});
