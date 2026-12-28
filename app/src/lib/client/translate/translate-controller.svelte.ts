import { untrack } from "svelte";
import {
  COPY_FAILED_MESSAGE,
  copyToClipboard,
} from "#lib/client/ui/clipboard.ts";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
import { extractErrorMessage } from "#lib/client/ui/extract-error-message.ts";
import {
  getStoredTranslateSettings,
  buildPromptLanguageOptions,
  resolveLanguageTag,
  setStoredTranslateSettings,
  PROMPT_LANGUAGE_TAGS,
  TRANSLATE_DEFAULTS,
  splitTranslationUnits,
  type TranslateEngine,
} from "#lib/client/translate/translate.ts";
import {
  abandonEngineCreations,
  MODEL_UNAVAILABLE,
  detectEngineAvailability,
  destroyTranslationResources,
  prepareEngine,
  runTranslation,
  type TranslationDirectionChoice,
  type TranslationPreparationTarget,
} from "#lib/client/translate/translate-client.ts";

export function createTranslationController() {
  type TranslationRequest = {
    sourceText: string;
    nativeLanguage: string;
    foreignLanguage: string;
    engine: TranslateEngine;
    direction?: TranslationDirectionChoice;
  };

  type TranslatorPreparation = Extract<
    TranslationPreparationTarget,
    { kind: "translator" }
  >;

  type PendingPreparation = {
    request: TranslationRequest;
    translationUnits: readonly string[];
    preparation: readonly TranslationPreparationTarget[];
    selectedIndex: number;
    translationIndex: number;
    translatedText: string;
  };

  let nativeLanguage = $state<string>(TRANSLATE_DEFAULTS.nativeLanguage);
  let foreignLanguage = $state<string>(TRANSLATE_DEFAULTS.foreignLanguage);
  let selectedEngine = $state<TranslateEngine>(TRANSLATE_DEFAULTS.engine);
  let sourceText = $state("");
  let targetText = $state("");
  let copyResult = $state<"success" | "failure">();
  let copySequence = 0;
  let availableEngines = $state<TranslateEngine[]>([]);
  let availability = $state<
    "uninitialized" | "checking" | "ready" | "destroyed"
  >("uninitialized");
  const initialized = $derived(
    availability === "checking" || availability === "ready",
  );
  const availabilityReady = $derived(availability === "ready");
  let status = $state.raw({ message: "", failed: false });
  let availabilityFailure = $state("");
  type TranslationWork =
    | { phase: "idle" }
    | { phase: "scheduled"; timer: ReturnType<typeof setTimeout> }
    | { phase: "translating"; controller: AbortController }
    | { phase: "waiting"; pending: PendingPreparation; stale: boolean };
  type PreparationWork = {
    pending: PendingPreparation;
    progress: number;
    token: object;
  };
  type Work =
    | TranslationWork
    | ({ phase: "preparing" } & PreparationWork)
    | ({ phase: "refreshing"; latest: TranslationWork } & PreparationWork);
  let work = $state.raw<Work>({ phase: "idle" });
  const isPreparing = $derived(
    work.phase === "preparing" || work.phase === "refreshing",
  );
  const preparingTarget = $derived(
    work.phase === "preparing" || work.phase === "refreshing"
      ? work.pending.preparation[work.pending.selectedIndex]
      : undefined,
  );
  const preparationProgress = $derived(
    work.phase === "preparing" || work.phase === "refreshing"
      ? work.progress
      : undefined,
  );
  const pendingPreparation = $derived.by(() => {
    if (work.phase === "refreshing") {
      return work.latest.phase === "waiting"
        ? work.latest.pending
        : work.pending;
    }
    return work.phase === "waiting" || work.phase === "preparing"
      ? work.pending
      : undefined;
  });
  const pendingPreparationStale = $derived(
    (work.phase === "waiting" && work.stale) ||
      (work.phase === "refreshing" &&
        (work.latest.phase !== "waiting" || work.latest.stale)),
  );

  let directionPreparations = $state<readonly TranslatorPreparation[]>([]);
  let selectedDirection = $state<
    TranslatorPreparation["direction"] | undefined
  >(undefined);

  const selectedPreparationTarget = $derived(
    pendingPreparation?.preparation[pendingPreparation.selectedIndex],
  );
  const selectedDirectionIndex = $derived.by(() => {
    const pendingTarget = selectedPreparationTarget;
    const direction =
      pendingTarget?.kind === "translator"
        ? pendingTarget.direction
        : selectedDirection;
    const index = direction
      ? directionPreparations.findIndex(
          (target) => target.direction === direction,
        )
      : 0;
    return index >= 0 ? index : 0;
  });

  let requestSequence = 0;
  let availabilitySequence = 0;

  function showStatus(message: string): void {
    status = { message, failed: false };
  }

  function showFailure(message: string): void {
    status = { message, failed: true };
  }

  function cancelTranslation(previous: Work): void {
    if (previous.phase === "scheduled") clearTimeout(previous.timer);
    if (previous.phase === "translating") previous.controller.abort();
    if (previous.phase === "refreshing") cancelTranslation(previous.latest);
  }

  function transition(next: Work): void {
    const previous = work;
    work = next;
    cancelTranslation(previous);
  }

  function transitionTranslation(next: TranslationWork): void {
    if (work.phase === "refreshing") {
      const previous = work.latest;
      work = { ...work, latest: next };
      cancelTranslation(previous);
    } else {
      transition(next);
    }
  }

  const nativeTag = $derived(resolveLanguageTag(nativeLanguage));
  const foreignTag = $derived(resolveLanguageTag(foreignLanguage));
  const promptOptions = $derived(
    buildPromptLanguageOptions(nativeLanguage, foreignLanguage),
  );
  const languageStatus = $derived.by(() => {
    if (nativeTag === null || foreignTag === null) {
      return "母語・相手言語を解決できません。言語タグ（en・fr）を入力してください";
    }
    if (availableEngines.includes("translator") && promptOptions === null) {
      return `この設定では${MODEL_UNAVAILABLE.prompt}。対応言語: ${PROMPT_LANGUAGE_TAGS.join("・")}`;
    }
    return "";
  });
  const displayedStatus = $derived.by(() => {
    if (status.message) return status.message;
    if (!initialized || !availabilityReady) return "";
    if (availabilityFailure) return availabilityFailure;
    if (availableEngines.length === 0) {
      return "このブラウザはブラウザ内蔵の翻訳機能に対応していません。Chrome 138以降のデスクトップ版とブラウザ内蔵モデルが必要です";
    }
    if (pendingPreparationStale) return "";
    return languageStatus;
  });
  const translationFailed = $derived(
    status.message
      ? status.failed
      : initialized && availabilityReady && availableEngines.length === 0,
  );
  const busyLabel = $derived.by(() => {
    if (!initialized) return "";
    if (!availabilityReady) return "翻訳機能を確認中";
    if (pendingPreparationStale) return "入力または設定の変更を確認中";
    if (work.phase === "preparing") return "モデルを準備中";
    const translation = work.phase === "refreshing" ? work.latest : work;
    if (translation.phase === "translating") return "翻訳中";
    return "";
  });
  const sourceDisabled = $derived(
    initialized && availabilityReady && availableEngines.length === 0,
  );

  function makeCurrentRequest(
    direction: TranslationDirectionChoice | undefined,
  ): TranslationRequest {
    return {
      sourceText,
      nativeLanguage,
      foreignLanguage,
      engine: selectedEngine,
      direction: selectedEngine === "translator" ? direction : undefined,
    };
  }

  function isCurrentRequest(request: TranslationRequest): boolean {
    return (
      request.sourceText === sourceText &&
      request.nativeLanguage === nativeLanguage &&
      request.foreignLanguage === foreignLanguage &&
      request.engine === selectedEngine &&
      request.direction ===
        (selectedEngine === "translator" ? selectedDirection : undefined)
    );
  }

  function saveSettings(): void {
    setStoredTranslateSettings({
      nativeLanguage,
      foreignLanguage,
      engine: selectedEngine,
    });
  }

  function markPendingPreparationStale(): void {
    if (work.phase === "preparing") {
      work = { ...work, phase: "refreshing", latest: { phase: "idle" } };
    } else if (work.phase === "waiting") {
      work = { ...work, stale: true };
    } else if (work.phase === "refreshing" && work.latest.phase === "waiting") {
      work = { ...work, latest: { ...work.latest, stale: true } };
    } else {
      transitionTranslation({ phase: "idle" });
    }
  }

  function invalidatePendingPreparation(): void {
    transition({ phase: "idle" });
    abandonEngineCreations();
  }

  function resetSettings(): void {
    resetCopy();
    selectedDirection = undefined;
    directionPreparations = [];
    showStatus("");
    invalidatePendingPreparation();
    saveSettings();
  }

  function handleNativeLanguageInput(value: string): void {
    if (nativeLanguage === value) return;
    nativeLanguage = value;
    resetSettings();
  }

  function handleForeignLanguageInput(value: string): void {
    if (foreignLanguage === value) return;
    foreignLanguage = value;
    resetSettings();
  }

  function handleEngineChange(value: TranslateEngine): void {
    if (selectedEngine === value) return;
    selectedEngine = value;
    resetSettings();
  }

  function handleSourceInput(value: string): void {
    if (sourceText === value) return;
    sourceText = value;
    resetCopy();
    showStatus("");
    markPendingPreparationStale();
    if (!sourceText.trim()) targetText = "";
  }

  function handlePreparationDirectionChange(selectedIndex: number): void {
    if (
      !Number.isInteger(selectedIndex) ||
      selectedIndex < 0 ||
      selectedIndex >= directionPreparations.length
    ) {
      return;
    }
    const selectedTarget = directionPreparations[selectedIndex];
    if (!selectedTarget) return;

    if (isPreparing) return;
    if (work.phase === "waiting") {
      const pendingIndex = work.pending.preparation.findIndex(
        (target) =>
          target.kind === "translator" &&
          target.direction === selectedTarget.direction,
      );
      if (pendingIndex >= 0) {
        work = {
          ...work,
          pending: { ...work.pending, selectedIndex: pendingIndex },
        };
        return;
      }
    }

    selectedDirection = selectedTarget.direction;
    if (availabilityReady)
      scheduleTranslation(makeCurrentRequest(selectedDirection));
    showStatus("");
  }

  function updateDirectionPreparations(
    preparation: readonly TranslationPreparationTarget[],
  ): void {
    const next = [...directionPreparations];
    for (const target of preparation) {
      if (target.kind === "translator") {
        const index = next.findIndex(
          (candidate) => candidate.direction === target.direction,
        );
        if (index >= 0) next[index] = target;
        else next.push(target);
      }
    }
    directionPreparations = next;
  }

  async function executeTranslation(
    request: TranslationRequest,
    sequence: number,
    resume?: Pick<
      PendingPreparation,
      "translationUnits" | "translationIndex" | "translatedText"
    >,
  ): Promise<void> {
    if (
      sequence !== requestSequence ||
      !request.sourceText.trim() ||
      !availableEngines.includes(request.engine)
    ) {
      return;
    }

    const controller = new AbortController();
    transitionTranslation({ phase: "translating", controller });
    const translationUnits =
      resume?.translationUnits ?? splitTranslationUnits(request.sourceText);
    const startIndex = resume?.translationIndex ?? 0;
    let translatedText = resume?.translatedText ?? "";
    resetCopy();
    targetText = translatedText;
    showStatus("");

    try {
      for (let index = startIndex; index < translationUnits.length; index++) {
        if (sequence !== requestSequence || controller.signal.aborted) {
          return;
        }
        const translationUnit = translationUnits[index];
        if (translationUnit === undefined) continue;
        let receivedChunk = false;
        const result = await runTranslation(
          translationUnit,
          request.nativeLanguage,
          request.foreignLanguage,
          request.engine,
          controller.signal,
          (chunk) => {
            if (sequence === requestSequence && !controller.signal.aborted) {
              if (!receivedChunk && translatedText) {
                translatedText += "\n\n";
              }
              receivedChunk = true;
              translatedText += chunk;
              resetCopy();
              targetText = translatedText;
            }
          },
          request.direction,
        );

        if (sequence !== requestSequence || controller.signal.aborted) {
          return;
        }

        if (result.status === "prepare") {
          const translatorPreparations = result.preparation.filter(
            (target): target is TranslatorPreparation =>
              target.kind === "translator",
          );
          const directionChoicePreparations = translatorPreparations.filter(
            (target) => target.requiresDirectionChoice,
          );
          if (directionChoicePreparations.length > 0) {
            updateDirectionPreparations(directionChoicePreparations);
          } else {
            directionPreparations = [];
            selectedDirection = undefined;
          }
          const selectedIndex = request.direction
            ? result.preparation.findIndex(
                (target) =>
                  target.kind === "translator" &&
                  target.direction === request.direction,
              )
            : 0;
          const pending: PendingPreparation = {
            request,
            translationUnits,
            preparation: result.preparation,
            selectedIndex: selectedIndex >= 0 ? selectedIndex : 0,
            translationIndex: index,
            translatedText,
          };
          transitionTranslation({ phase: "waiting", pending, stale: false });
          showStatus("準備が必要です");
          return;
        }
        if (result.status === "unavailable") {
          showFailure(result.message);
          return;
        }
      }
      showStatus("");
    } catch (error) {
      if (sequence === requestSequence && !controller.signal.aborted) {
        showFailure(
          extractErrorMessage(
            error,
            "通信状況を確かめてから、原文を少し書き換えると翻訳をやり直せます",
          ),
        );
      }
    } finally {
      const current = work.phase === "refreshing" ? work.latest : work;
      if (
        current.phase === "translating" &&
        current.controller === controller
      ) {
        transitionTranslation({ phase: "idle" });
      }
    }
  }

  async function handlePrepare(): Promise<void> {
    if (
      work.phase !== "waiting" ||
      work.stale ||
      !isCurrentRequest(work.pending.request)
    )
      return;
    const pending = work.pending;
    const selectedTarget = pending.preparation[pending.selectedIndex];
    if (!selectedTarget) return;

    if (
      selectedTarget.requiresUserActivation &&
      typeof navigator !== "undefined" &&
      navigator.userActivation &&
      !navigator.userActivation.isActive
    ) {
      showStatus("準備するにはこのボタンをもう一度押してください");
      return;
    }

    const token = {};
    transition({
      phase: "preparing",
      pending,
      progress: 0,
      token,
    });
    showStatus("");
    const currentPreparation = () =>
      (work.phase === "preparing" || work.phase === "refreshing") &&
      work.token === token
        ? work
        : undefined;
    try {
      await prepareEngine({
        engine: pending.request.engine,
        preparation: [selectedTarget],
        onProgress: (progress) => {
          const current = currentPreparation();
          if (current?.phase === "preparing") {
            work = { ...current, progress: Math.round(progress * 100) };
          }
        },
      });

      const current = currentPreparation();
      if (current?.phase !== "preparing" || !isCurrentRequest(pending.request))
        return;
      if (
        selectedTarget.kind === "translator" &&
        selectedTarget.requiresDirectionChoice
      ) {
        selectedDirection = selectedTarget.direction;
        updateDirectionPreparations(pending.preparation);
      } else {
        selectedDirection = undefined;
        directionPreparations = [];
      }
      const request = makeCurrentRequest(selectedDirection);
      transition({ phase: "idle" });
      void executeTranslation(request, ++requestSequence, pending);
    } catch (error) {
      const current = currentPreparation();
      if (current?.phase === "preparing" && isCurrentRequest(pending.request)) {
        showFailure(
          extractErrorMessage(
            error,
            "通信状況を確かめてから、もう一度準備してください",
          ),
        );
        transition({ phase: "waiting", pending, stale: false });
      }
    } finally {
      const current = currentPreparation();
      if (current?.phase === "refreshing") work = current.latest;
      else if (current) transition({ phase: "idle" });
    }
  }

  function resetCopy(): void {
    copySequence++;
    copyResult = undefined;
  }

  async function copyTranslation(): Promise<void> {
    if (!targetText) return;
    resetCopy();
    const sequence = copySequence;
    const copied = await copyToClipboard(targetText);
    if (sequence !== copySequence) return;
    if (copied) copyResult = "success";
    else if (translationFailed || work.phase !== "idle") copyResult = "failure";
    else showErrorToast(COPY_FAILED_MESSAGE);
  }

  $effect(() => {
    const native = nativeLanguage;
    const foreign = foreignLanguage;
    if (!initialized) return;

    availability = "checking";
    availabilityFailure = "";
    const sequence = ++availabilitySequence;
    void detectEngineAvailability(native, foreign)
      .then((engines) => {
        if (sequence !== availabilitySequence) return;
        availableEngines = [...engines];
        availability = "ready";
      })
      .catch((error: unknown) => {
        if (sequence !== availabilitySequence) return;
        availableEngines = [];
        availability = "ready";
        availabilityFailure = extractErrorMessage(
          error,
          "通信状況を確かめてから、画面を開き直してください",
        );
      });
  });

  $effect(() => {
    if (!initialized || !availabilityReady) return;
    if (availableEngines.includes(selectedEngine)) return;

    selectedEngine = availableEngines[0] ?? TRANSLATE_DEFAULTS.engine;
    saveSettings();
  });

  function scheduleTranslation(request: TranslationRequest): void {
    const sequence = ++requestSequence;
    resetCopy();
    showStatus("");
    if (
      !request.sourceText.trim() ||
      !availableEngines.includes(request.engine)
    ) {
      transitionTranslation({ phase: "idle" });
      targetText = "";
      return;
    }
    const timer = setTimeout(() => {
      void executeTranslation(request, sequence);
    }, 600);
    transitionTranslation({ phase: "scheduled", timer });
  }

  $effect(() => {
    const request = makeCurrentRequest(untrack(() => selectedDirection));
    if (!availabilityReady) return;
    void availableEngines;
    untrack(() => scheduleTranslation(request));
  });

  function initialize(): void {
    if (initialized) return;
    const settings = getStoredTranslateSettings();
    nativeLanguage = settings.nativeLanguage;
    foreignLanguage = settings.foreignLanguage;
    selectedEngine = settings.engine;
    availability = "checking";
  }

  function destroy(): void {
    resetCopy();
    availability = "destroyed";
    availabilitySequence++;
    requestSequence++;
    transition({ phase: "idle" });
    destroyTranslationResources();
  }

  return {
    get nativeLanguage() {
      return nativeLanguage;
    },
    get foreignLanguage() {
      return foreignLanguage;
    },
    get selectedEngine() {
      return selectedEngine;
    },
    get sourceText() {
      return sourceText;
    },
    get targetText() {
      return targetText;
    },
    get copyResult() {
      return copyResult;
    },
    get availableEngines() {
      return availableEngines;
    },
    get availabilityReady() {
      return availabilityReady;
    },
    get initialized() {
      return initialized;
    },
    get isPreparing() {
      return isPreparing;
    },
    get preparationProgress() {
      return preparationProgress;
    },
    get pendingPreparation() {
      return pendingPreparation;
    },
    get pendingPreparationStale() {
      return pendingPreparationStale;
    },
    get directionPreparations() {
      return directionPreparations;
    },
    get selectedDirection() {
      return selectedDirection;
    },
    get preparingTarget() {
      return preparingTarget;
    },
    get selectedPreparationTarget() {
      return selectedPreparationTarget;
    },
    get selectedDirectionIndex() {
      return selectedDirectionIndex;
    },
    get displayedStatus() {
      return displayedStatus;
    },
    get translationFailed() {
      return translationFailed;
    },
    get busyLabel() {
      return busyLabel;
    },
    get sourceDisabled() {
      return sourceDisabled;
    },
    handleNativeLanguageInput,
    handleForeignLanguageInput,
    handleEngineChange,
    handleSourceInput,
    handlePreparationDirectionChange,
    handlePrepare,
    copyTranslation,
    initialize,
    destroy,
  };
}
