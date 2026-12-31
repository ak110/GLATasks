<script lang="ts">
    import {
        errorBoxClass,
        hintTextClass,
        inputClass,
        labelTextClass,
    } from "#lib/components/ui/styles.ts";
    import PageBody from "#lib/components/layout/PageBody.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { onDestroy, onMount, tick } from "svelte";
    import { createDraft } from "#lib/client/ui/drafts.svelte.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
    import Header from "#lib/components/layout/Header.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { describePreparationDirection } from "#lib/client/translate/translate-client.ts";
    import { createTranslationController } from "#lib/client/translate/translate-controller.svelte.ts";
    import type { TranslateEngine } from "#lib/client/translate/translate.ts";

    const translation = createTranslationController();
    let prepareButtonEl = $state<HTMLButtonElement | null>(null);
    let copyButtonEl = $state<HTMLButtonElement | null>(null);
    let sourceEl = $state<HTMLTextAreaElement>();
    let directionEl = $state<HTMLSelectElement>();
    let targetEl = $state<HTMLTextAreaElement>();
    const draft = createDraft({
        key: () => draftKeys.translateSource,
        read: () => ({ text: translation.sourceText }),
        apply: ({ text }) => translation.handleSourceInput(text),
    });
    onMount(() => {
        translation.initialize();
        draft.open({ text: "" }, "add");
    });
    onDestroy(translation.destroy);

    // pyfltr: allow-comment — 失敗の文の分だけ本文の領域が縮む。押し直すボタンを、その領域の外に残さない。
    function keepRetryButtonVisible(failure: HTMLElement) {
        const observer = new ResizeObserver(() => {
            const button =
                document.activeElement === copyButtonEl
                    ? copyButtonEl
                    : prepareButtonEl;
            button?.scrollIntoView({ block: "nearest" });
        });
        observer.observe(failure);
        return () => observer.disconnect();
    }

    function handleNativeLanguageInput(event: Event): void {
        translation.handleNativeLanguageInput(
            (event.currentTarget as HTMLInputElement).value,
        );
    }

    function handleForeignLanguageInput(event: Event): void {
        translation.handleForeignLanguageInput(
            (event.currentTarget as HTMLInputElement).value,
        );
    }

    function handleEngineChange(event: Event): void {
        translation.handleEngineChange(
            (event.currentTarget as HTMLSelectElement).value as TranslateEngine,
        );
    }

    function handleSourceInput(event: Event): void {
        translation.handleSourceInput(
            (event.currentTarget as HTMLTextAreaElement).value,
        );
    }

    function handlePreparationDirectionChange(event: Event): void {
        translation.handlePreparationDirectionChange(
            Number((event.currentTarget as HTMLSelectElement).value),
        );
    }

    const showsEngineSelect = $derived(
        translation.availableEngines.includes("prompt"),
    );
    let hasShownEngineSelect = $state(false);
    $effect(() => {
        if (showsEngineSelect) hasShownEngineSelect = true;
    });

    const showsDirectionSelect = $derived(
        !translation.sourceDisabled &&
            translation.directionPreparations.length > 1,
    );
    const showsPrepareButton = $derived(
        translation.pendingPreparation !== undefined &&
            !translation.sourceDisabled,
    );
    const shownDirection = $derived(
        translation.selectedPreparationTarget ??
            (translation.selectedDirection
                ? translation.directionPreparations[
                      translation.selectedDirectionIndex
                  ]
                : undefined),
    );

    $effect.pre(() => {
        if (
            showsPrepareButton ||
            !prepareButtonEl ||
            document.activeElement !== prepareButtonEl
        )
            return;
        void tick().then(() => {
            if (document.activeElement === document.body)
                (directionEl ?? targetEl)?.focus();
        });
    });
</script>

<svelte:head>
    <title>翻訳 - GLATasks</title>
</svelte:head>

<Header page="translate" isLoading={false} />

{#snippet failure()}
    <p
        {@attach keepRetryButtonVisible}
        role="alert"
        class={errorBoxClass}
        data-testid="translate-failure"
    >
        {translation.failureMessage}
    </p>
{/snippet}

<!-- pyfltr: allow-comment(判断の理由) — 利用者の指定: 題名の下に、自動で翻訳することの説明を置かない（20261230-230157-602.md） -->
<PageBody
    title="翻訳"
    fill
    wide
    failure={translation.failureMessage ? failure : undefined}
>
    <div
        class={[
            "mb-4 grid shrink-0 gap-3 sm:grid-cols-2",
            hasShownEngineSelect && "grid-rows-3 sm:grid-rows-2",
        ]}
    >
        <label class="grid gap-1 {labelTextClass}">
            <span>入力側の言語（母語）</span>
            <input
                type="text"
                value={translation.nativeLanguage}
                oninput={handleNativeLanguageInput}
                class={inputClass}
                data-testid="translate-native-input"
            />
        </label>
        <label class="grid gap-1 {labelTextClass}">
            <span>母語のときの翻訳先</span>
            <input
                type="text"
                value={translation.foreignLanguage}
                oninput={handleForeignLanguageInput}
                class={inputClass}
                data-testid="translate-foreign-input"
            />
        </label>
        {#if showsEngineSelect}
            <label class="grid gap-1 {labelTextClass}">
                <span>翻訳エンジン</span>
                <select
                    value={translation.selectedEngine}
                    onchange={handleEngineChange}
                    class={inputClass}
                    data-testid="translate-engine-select"
                >
                    {#if translation.availableEngines.includes("translator")}
                        <option value="translator">Translator API</option>
                    {/if}
                    {#if translation.availableEngines.includes("prompt")}
                        <option value="prompt">Prompt API</option>
                    {/if}
                </select>
            </label>
        {/if}
    </div>

    <DraftRestore {draft} focus={() => sourceEl} class="mb-3 shrink-0" />
    <div
        class="grid min-h-0 flex-1 gap-3 sm:grid-cols-2"
        data-testid="translate-editor-grid"
    >
        <div class="flex min-h-64 min-w-0 flex-col gap-2 sm:min-h-0">
            <label
                for="translate-source"
                class="flex min-h-9.5 items-center {labelTextClass}"
            >
                原文
            </label>
            <textarea
                id="translate-source"
                data-draft
                bind:this={sourceEl}
                value={translation.sourceText}
                oninput={handleSourceInput}
                disabled={translation.sourceDisabled}
                aria-busy={!translation.initialized ||
                    !translation.availabilityReady}
                placeholder="翻訳する文章を入力"
                class="min-h-64 flex-1 resize-none sm:min-h-0 {inputClass}"
                data-testid="translate-source-input"></textarea>
        </div>

        <div class="flex min-h-64 min-w-0 flex-col gap-2 sm:min-h-0">
            <div class="flex min-h-9.5 items-center justify-between gap-2">
                <label for="translate-target" class={labelTextClass}>
                    訳文
                </label>
                <Button
                    bind:element={copyButtonEl}
                    class="scroll-my-2"
                    onclick={translation.copyTranslation}
                    disabled={!translation.targetText}
                    variant="secondary"
                    data-testid="translate-copy-btn"
                >
                    コピー
                </Button>
            </div>
            <textarea
                id="translate-target"
                bind:this={targetEl}
                value={translation.targetText}
                readonly
                class="min-h-64 flex-1 resize-none sm:min-h-0 {inputClass}"
                data-testid="translate-target-output"></textarea>
        </div>
    </div>

    <div class="mt-3 flex min-h-9 shrink-0 flex-wrap items-center gap-3">
        {#if showsDirectionSelect}
            <label
                class="flex items-center gap-2 {labelTextClass}"
                data-testid="translate-direction-field"
            >
                <span>翻訳方向</span>
                <select
                    bind:this={directionEl}
                    value={translation.selectedDirectionIndex}
                    onchange={handlePreparationDirectionChange}
                    disabled={translation.isPreparing ||
                        translation.pendingPreparationStale}
                    class={inputClass}
                    data-testid="translate-direction-select"
                >
                    {#each translation.directionPreparations as target, index (target.direction)}
                        <option value={index}>
                            {describePreparationDirection(target)}
                        </option>
                    {/each}
                </select>
            </label>
        {:else if shownDirection && !showsPrepareButton}
            <span
                class={hintTextClass}
                data-testid="translate-direction-status"
            >
                {describePreparationDirection(shownDirection)}
            </span>
        {/if}
        <div
            class="flex flex-wrap items-center gap-3 {showsDirectionSelect
                ? 'min-h-9.5 min-w-40'
                : ''}"
        >
            {#if showsPrepareButton}
                <Button
                    bind:element={prepareButtonEl}
                    onclick={translation.handlePrepare}
                    busy={translation.isPreparing ||
                        translation.pendingPreparationStale}
                    variant="primary"
                    data-testid="translate-prepare-btn"
                >
                    {#if translation.isPreparing && translation.preparationProgress !== undefined}
                        {#if translation.preparingTarget && !showsDirectionSelect}
                            準備中（{describePreparationDirection(
                                translation.preparingTarget,
                            )}・{translation.preparationProgress}%）
                        {:else}
                            準備中（{translation.preparationProgress}%）
                        {/if}
                    {:else if shownDirection && !showsDirectionSelect}
                        モデルを準備する（{describePreparationDirection(
                            translation.preparingTarget ?? shownDirection,
                        )}）
                    {:else}
                        モデルを準備する
                    {/if}
                </Button>
            {/if}
            <div
                class="flex items-center gap-2"
                hidden={translation.translationFailed}
            >
                <p
                    class={hintTextClass}
                    aria-live="polite"
                    data-testid="translate-status"
                >
                    {translation.displayedStatus}
                </p>
                <BusyIndicator
                    busy={translation.busyLabel !== ""}
                    label={translation.busyLabel}
                />
            </div>
        </div>
    </div>
</PageBody>
