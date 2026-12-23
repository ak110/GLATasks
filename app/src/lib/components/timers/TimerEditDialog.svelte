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
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { getUtcOffsetMinutes } from "#lib/date-time.ts";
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
        open: boolean;
        mode: "create" | "edit";
        ephemeral: boolean;
        name: string;
        timerMode: TimerFormSubmission["mode"];
        baseSeconds: number;
        targetMinutes: number | null;
        adjustMinutes: number;
        ringSeconds: number;
        onSubmit: (data: TimerFormSubmission) => void;
        submitting?: boolean;
        onInputChange?: (data: TimerFormSubmission | undefined) => void;
        onClose: () => void;
        onSaveAsDefault?: (
            preferences: RouterInputs["users"]["updatePreferences"],
        ) => void;
    }

    let {
        session = 0,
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
        onInputChange,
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
    let savedDefaults = $state("");
    const settings = $derived(
        JSON.stringify([
            localTimerMode,
            localBaseTime,
            localAdjustMinutes,
            localRingSeconds,
        ]),
    );
    const initialSettings = $derived(
        JSON.stringify([
            initialTimerMode,
            formatTime(initialBaseSeconds),
            initialAdjustMinutes,
            initialRingSeconds,
        ]),
    );
    // pyfltr: allow-comment — 既定値として保存した設定は、閉じても失われないので変更に数えない。
    const draft = $derived(
        JSON.stringify([
            localName,
            localTargetTime,
            settings === savedDefaults ? initialSettings : settings,
        ]),
    );
    let nameInputEl = $state<HTMLInputElement | null>(null);
    let formEl = $state<HTMLFormElement | null>(null);

    $effect(() => {
        void session;
        if (open) {
            timeError = "";
            savedDefaults = "";
            localName = initialName;
            localTimerMode = initialTimerMode;
            localBaseTime = formatTime(initialBaseSeconds);
            localTargetTime =
                initialTargetMinutes !== null
                    ? formatTargetTime(initialTargetMinutes)
                    : "";
            localAdjustMinutes = initialAdjustMinutes;
            localRingSeconds = initialRingSeconds;
            queueMicrotask(() => nameInputEl?.focus());
        }
    });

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
            const baseSeconds = parseTimeInput(localBaseTime);
            if (baseSeconds === null || baseSeconds <= 0) return;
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

    function handleSubmit() {
        if (submitting) return;
        const data = getSubmission();
        if (data) {
            onSubmit(data);
            return;
        }
        timeError =
            localTimerMode === "alarm"
                ? "目標時刻を入力してください。"
                : "ベース時間は、00:10:00のように1秒以上で入力してください。";
        timeInputEl?.focus();
    }

    function handleSaveAsDefault() {
        if (!onSaveAsDefault) return;
        // 送信ボタンと異なりブラウザ標準の制約検証を経由しないため明示的に呼び出す
        if (formEl && !formEl.reportValidity()) return;
        const baseSeconds =
            localTimerMode === "countdown"
                ? (parseTimeInput(localBaseTime) ?? undefined)
                : undefined;
        if (mode === "create") savedDefaults = settings;
        onSaveAsDefault({
            ringSeconds: localRingSeconds,
            baseSeconds: baseSeconds,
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
    {draft}
    initialFocus={() => nameInputEl}
    titleTestId="timer-dialog-title"
>
    <form
        bind:this={formEl}
        oninput={() => onInputChange?.(getSubmission())}
        onchange={() => onInputChange?.(getSubmission())}
        onsubmit={(e) => {
            e.preventDefault();
            handleSubmit();
        }}
        class="flex flex-col gap-4"
    >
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
                    onInputChange?.(getSubmission());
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
                    onInputChange?.(getSubmission());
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

        <DialogActions>
            {#snippet aside()}{#if onSaveAsDefault}<Button
                        onclick={handleSaveAsDefault}
                        variant="secondary"
                        title="現在のフォーム値を新規作成時の既定値として保存する"
                        data-testid="timer-save-default-btn"
                    >
                        現在の値を既定として保存
                    </Button>{/if}{/snippet}
            <BusyIndicator busy={submitting} label="保存中" />
            <CancelButton />
            <Button
                type="submit"
                disabled={submitting}
                variant="primary"
                size="lg"
                data-testid="timer-submit-btn"
            >
                {mode === "create" ? "追加" : "保存"}
            </Button>
        </DialogActions>
    </form>
</Dialog>
