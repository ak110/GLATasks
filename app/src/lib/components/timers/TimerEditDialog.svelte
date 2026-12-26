<script lang="ts">
    import {
        errorTextClass,
        fieldLabelClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import ToggleButton from "#lib/components/ui/ToggleButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { getUtcOffsetMinutes } from "#lib/date-time.ts";
    import { createDraft, submitDraft } from "#lib/client/ui/drafts.svelte.ts";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

    import {
        TIMER_DEFAULT_ADJUST_MINUTES,
        TIMER_DEFAULT_RING_SECONDS,
    } from "#lib/schemas.ts";
    import type { RouterInputs } from "#lib/client/trpc.ts";
    import type { TimerFormSubmission } from "#lib/client/timers/timer-form-types.ts";
    import {
        formatTime,
        parseTimeInput,
        formatTargetTime,
        parseTargetTime,
    } from "#lib/timer-utils.ts";

    interface Props {
        session?: number;
        draftKey: string;
        open: boolean;
        mode: "create" | "edit";
        ephemeral: boolean;
        name: string;
        timerMode: TimerFormSubmission["mode"];
        baseSeconds: number;
        targetMinutes: number | null;
        adjustMinutes: number;
        ringSeconds: number;
        onSubmit: (data: TimerFormSubmission) => Promise<boolean>;
        submitting?: boolean;
        onClose: () => void;
        onSaveAsDefault?: (
            preferences: RouterInputs["users"]["updatePreferences"],
        ) => void;
    }

    let {
        session = 0,
        draftKey,
        open,
        mode,
        ephemeral,
        name: initialName,
        timerMode: initialTimerMode,
        baseSeconds: initialBaseSeconds,
        targetMinutes: initialTargetMinutes,
        adjustMinutes: initialAdjustMinutes,
        ringSeconds: initialRingSeconds,
        onSubmit,
        submitting = false,
        onClose,
        onSaveAsDefault,
    }: Props = $props();

    const dialogTitle = $derived(
        mode === "edit"
            ? "タイマーの編集"
            : ephemeral
              ? "一時タイマーの追加"
              : "タイマーの追加",
    );

    let localName = $state("");
    let localTimerMode = $state<TimerFormSubmission["mode"]>("countdown");
    let localBaseTime = $state("");
    let localTargetTime = $state("");
    let localAdjustMinutes = $state(TIMER_DEFAULT_ADJUST_MINUTES);
    let localRingSeconds = $state(TIMER_DEFAULT_RING_SECONDS);
    let timeError = $state("");
    let timeInputEl = $state<HTMLInputElement | null>(null);
    const draft = createDraft({
        key: () => draftKey,
        read: () => ({
            name: localName,
            timerMode: localTimerMode,
            baseTime: localBaseTime,
            targetTime: localTargetTime,
            adjustMinutes: localAdjustMinutes,
            ringSeconds: localRingSeconds,
        }),
        apply: (value) => {
            localName = value.name;
            localTimerMode = value.timerMode;
            localBaseTime = value.baseTime;
            localTargetTime = value.targetTime;
            localAdjustMinutes = value.adjustMinutes;
            localRingSeconds = value.ringSeconds;
        },
    });
    type FormValue = Parameters<typeof draft.open>[0];

    function describeForm(value: FormValue): string {
        return [
            value.name || "名前なし",
            value.timerMode === "alarm"
                ? `アラーム ${value.targetTime}`
                : `カウントダウン ${value.baseTime}`,
            `延長/削減の単位: ${value.adjustMinutes}分`,
            `鳴らす時間: ${value.ringSeconds}秒`,
        ].join("\n");
    }

    let nameInputEl = $state<HTMLInputElement | null>(null);
    let formEl = $state<HTMLFormElement | null>(null);

    $effect(() => {
        void session;
        if (open) {
            timeError = "";
            draft.open(
                {
                    name: initialName,
                    timerMode: initialTimerMode,
                    baseTime: formatTime(initialBaseSeconds),
                    targetTime:
                        initialTargetMinutes !== null
                            ? formatTargetTime(initialTargetMinutes)
                            : "",
                    adjustMinutes: initialAdjustMinutes,
                    ringSeconds: initialRingSeconds,
                },
                mode === "create" ? "add" : "edit",
            );
            queueMicrotask(() => nameInputEl?.focus());
        } else draft.close();
    });

    function parseBaseSeconds(): number | null {
        return parseTimeInput(localBaseTime) || null;
    }

    function getSubmission(): TimerFormSubmission | undefined {
        if (localTimerMode === "alarm") {
            const target = parseTargetTime(localTargetTime);
            if (target === null) return;
            return {
                name: localName.trim(),
                mode: "alarm",
                baseSeconds: 0,
                targetMinutes: target,
                tzOffsetMinutes: getUtcOffsetMinutes(),
                adjustMinutes: localAdjustMinutes,
                ringSeconds: localRingSeconds,
            };
        } else {
            const baseSeconds = parseBaseSeconds();
            if (baseSeconds === null) return;
            return {
                name: localName.trim(),
                mode: "countdown",
                baseSeconds: baseSeconds,
                targetMinutes: null,
                tzOffsetMinutes: null,
                adjustMinutes: localAdjustMinutes,
                ringSeconds: localRingSeconds,
            };
        }
    }

    async function handleSubmit() {
        if (submitting) return;
        const data = getSubmission();
        if (data) {
            const submission = draft.submission();
            const openedSession = session;
            let unchanged = false;
            const saved = await submitDraft(submission, async () => {
                const result = await onSubmit(data);
                unchanged =
                    open &&
                    session === openedSession &&
                    draft.submission().value === submission.value;
                return result;
            });
            if (saved && unchanged) onClose();
            return;
        }
        showTimeError();
    }

    function showTimeError() {
        timeError =
            localTimerMode === "alarm"
                ? "目標時刻を入力してください。"
                : "ベース時間は、00:10:00のように、1秒以上99:59:59以下で入力してください。";
        timeInputEl?.focus();
    }

    function handleSaveAsDefault() {
        if (!onSaveAsDefault) return;
        // 送信ボタンと異なりブラウザ標準の制約検証を経由しないため明示的に呼び出す
        if (formEl && !formEl.reportValidity()) return;
        const baseSeconds =
            localTimerMode === "countdown" ? parseBaseSeconds() : undefined;
        if (baseSeconds === null) {
            showTimeError();
            return;
        }
        onSaveAsDefault({
            ringSeconds: localRingSeconds,
            baseSeconds,
            adjustMinutes: localAdjustMinutes,
            mode: localTimerMode,
        });
    }
</script>

<Dialog
    {open}
    title={dialogTitle}
    widthClass="max-w-md"
    {onClose}
    initialFocus={() => nameInputEl}
    titleTestId="timer-dialog-title"
>
    <DraftChoice {draft} describe={describeForm} focus={() => nameInputEl} />
    <form
        bind:this={formEl}
        data-draft
        hidden={draft.conflict !== undefined}
        onsubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
        }}
        class="flex flex-col gap-4"
    >
        <DraftRestore {draft} focus={() => nameInputEl} />
        <div>
            <label for="timer-name" class={fieldLabelClass}> 名前 </label>
            <input
                id="timer-name"
                type="text"
                bind:value={localName}
                bind:this={nameInputEl}
                class="w-full {inputClass}"
                placeholder="例: 作業タイマー"
                maxlength="255"
                data-testid="timer-name-input"
            />
        </div>

        <div class="flex gap-1" data-testid="timer-mode-selector">
            <ToggleButton
                onclick={() => {
                    localTimerMode = "countdown";
                    timeError = "";
                }}
                selected={localTimerMode === "countdown"}
                data-testid="timer-mode-countdown"
            >
                カウントダウン
            </ToggleButton>
            <ToggleButton
                onclick={() => {
                    localTimerMode = "alarm";
                    timeError = "";
                }}
                selected={localTimerMode === "alarm"}
                data-testid="timer-mode-alarm"
            >
                アラーム
            </ToggleButton>
        </div>

        {#if localTimerMode === "countdown"}
            <div>
                <label for="timer-base-time" class={fieldLabelClass}>
                    ベース時間
                </label>
                <input
                    bind:this={timeInputEl}
                    oninput={() => (timeError = "")}
                    aria-invalid={timeError ? "true" : undefined}
                    aria-describedby={timeError
                        ? "timer-time-error"
                        : undefined}
                    id="timer-base-time"
                    type="text"
                    bind:value={localBaseTime}
                    class="w-full font-mono {inputClass}"
                    placeholder="HH:MM:SS"
                    data-testid="timer-base-time-input"
                />
                {#if timeError}<p
                        id="timer-time-error"
                        role="alert"
                        class="mt-1 {errorTextClass}"
                    >
                        {timeError}
                    </p>{/if}
            </div>
        {:else}
            <div>
                <label for="timer-target-time" class={fieldLabelClass}>
                    目標時刻
                </label>
                <input
                    bind:this={timeInputEl}
                    oninput={() => (timeError = "")}
                    aria-invalid={timeError ? "true" : undefined}
                    aria-describedby={timeError
                        ? "timer-time-error"
                        : undefined}
                    id="timer-target-time"
                    type="time"
                    bind:value={localTargetTime}
                    class="w-full font-mono {inputClass}"
                    data-testid="timer-target-time-input"
                />
                {#if timeError}<p
                        id="timer-time-error"
                        role="alert"
                        class="mt-1 {errorTextClass}"
                    >
                        {timeError}
                    </p>{/if}
            </div>
        {/if}

        <div>
            <label for="timer-adjust" class={fieldLabelClass}>
                延長/削減の単位（分）
            </label>
            <input
                id="timer-adjust"
                type="number"
                bind:value={localAdjustMinutes}
                min="1"
                max="999"
                required
                class="w-24 text-center {inputClass}"
                data-testid="timer-adjust-input"
            />
        </div>

        <div>
            <label for="timer-ring-seconds" class={fieldLabelClass}>
                鳴らす時間（秒）
            </label>
            <input
                id="timer-ring-seconds"
                type="number"
                bind:value={localRingSeconds}
                min="1"
                max="3600"
                required
                class="w-24 text-center {inputClass}"
                data-testid="timer-ring-seconds-input"
            />
        </div>

        <DialogActions busy={submitting}>
            {#snippet aside()}{#if onSaveAsDefault}<Button
                        onclick={handleSaveAsDefault}
                        variant="secondary"
                        title="現在のフォーム値を新規作成時の既定値として保存する"
                        data-testid="timer-save-default-btn"
                    >
                        現在の値を既定として保存
                    </Button>{/if}{/snippet}
            <CancelButton />
            <Button
                type="submit"
                busy={submitting}
                variant="primary"
                size="lg"
                data-testid="timer-submit-btn"
            >
                {mode === "create" ? "追加" : "保存"}
            </Button>
        </DialogActions>
    </form>
</Dialog>
