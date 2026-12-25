<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        actionAreaClass,
        cardClass,
        inputClass,
        nameAreaClass,
        subsectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
    import { getUtcOffsetMinutes } from "#lib/date-time.ts";

    import type { RouterInputs } from "#lib/client/trpc.ts";
    import type { TimerInfo } from "#lib/types.ts";
    import { getServerOffset } from "#lib/client/timers/time-sync.ts";
    import {
        calcTimerRemainingMs,
        formatTime,
        parseTimeInput,
        formatTargetTime,
        parseTargetTime,
        calcSecondsUntilTarget,
    } from "#lib/timer-utils.ts";

    interface Props {
        timer: TimerInfo;
        onStart: (timerId: RouterInputs["timers"]["start"]["timerId"]) => void;
        onPause: (timerId: RouterInputs["timers"]["pause"]["timerId"]) => void;
        onReset: (timerId: RouterInputs["timers"]["reset"]["timerId"]) => void;
        onAdjust: (
            timerId: RouterInputs["timers"]["adjust"]["timerId"],
            minutes: RouterInputs["timers"]["adjust"]["minutes"],
        ) => void;
        onSetTime: (
            timerId: RouterInputs["timers"]["setTime"]["timerId"],
            seconds: RouterInputs["timers"]["setTime"]["seconds"],
            targetMinutes?: RouterInputs["timers"]["setTime"]["targetMinutes"],
            tzOffsetMinutes?: RouterInputs["timers"]["setTime"]["tzOffsetMinutes"],
        ) => void;
        onEdit: (timer: TimerInfo) => void;
        onDelete: (timer: TimerInfo, skipConfirm: boolean) => void;
        isDragging?: boolean;
        dropIndicator?: "before" | "after" | null;
        onDragStart?: (timerId: number, e: PointerEvent) => void;
    }

    let {
        timer,
        onStart,
        onPause,
        onReset,
        onAdjust,
        onSetTime,
        onEdit,
        onDelete,
        isDragging = false,
        dropIndicator = null,
        onDragStart,
    }: Props = $props();

    let displaySeconds = $state(0);

    let editing = $state(false);
    let editValue = $state("");
    let editButton = $state<HTMLButtonElement>();

    function calcRemaining(): number {
        if (
            timer.mode === "alarm" &&
            !timer.running &&
            timer.targetMinutes !== null
        ) {
            return calcSecondsUntilTarget(timer.targetMinutes);
        }
        return Math.floor(
            calcTimerRemainingMs(timer, getServerOffset()) / 1000,
        );
    }

    const timerLabel = $derived(
        timer.name ||
            (timer.mode === "alarm" && timer.targetMinutes !== null
                ? formatTargetTime(timer.targetMinutes)
                : formatTime(timer.baseSeconds)),
    );

    const isStoppedAlarm = $derived(
        timer.mode === "alarm" &&
            !timer.running &&
            timer.targetMinutes !== null,
    );

    $effect(() => {
        displaySeconds = calcRemaining();

        if (timer.running) {
            const id = setInterval(() => {
                displaySeconds = calcRemaining();
            }, 1000);
            return () => clearInterval(id);
        }
    });

    const isExpired = $derived(timer.expired && !timer.running);

    const isTimeUp = $derived(
        displaySeconds <= 0 || (timer.expired && !timer.running),
    );
    const showEphemeralDeleteEmphasis = $derived(timer.ephemeral && isTimeUp);

    function startEditing() {
        if (timer.running) return;
        editing = true;
        if (timer.mode === "alarm" && timer.targetMinutes !== null) {
            editValue = formatTargetTime(timer.targetMinutes);
        } else {
            editValue = formatTime(displaySeconds);
        }
    }

    function commitEdit() {
        // pyfltr: allow-comment — 欄を消す時にもblurが届き、取り消した値の保存や二重の保存になるのを防ぐ。
        if (!editing) return;
        editing = false;
        if (timer.mode === "alarm") {
            const target = parseTargetTime(editValue);
            if (target !== null && target !== timer.targetMinutes) {
                const tzOffset = getUtcOffsetMinutes();
                onSetTime(timer.id, 0, target, tzOffset);
            }
        } else {
            const seconds = parseTimeInput(editValue);
            if (seconds !== null && seconds !== displaySeconds) {
                onSetTime(timer.id, seconds);
            }
        }
    }

    function focusEdit(input: HTMLInputElement) {
        input.focus();
        input.select();
    }

    function cancelEdit() {
        editing = false;
    }

    async function returnFocus() {
        await tick();
        editButton?.focus();
    }

    function handleEditKeydown(e: KeyboardEvent) {
        if (e.key === "Enter") {
            e.preventDefault();
            commitEdit();
            void returnFocus();
        } else if (e.key === "Escape") {
            e.preventDefault();
            cancelEdit();
            void returnFocus();
        }
    }
</script>

<div
    class={cardClass}
    class:opacity-50={isDragging}
    class:border-t-2={dropIndicator === "before"}
    class:border-t-primary={dropIndicator === "before"}
    class:border-b-2={dropIndicator === "after"}
    class:border-b-primary={dropIndicator === "after"}
    data-testid="timer-card"
    data-reorder-id={timer.id}
    role="listitem"
>
    <div class="mb-3 flex items-center justify-between gap-2">
        {#if onDragStart}
            <span
                class="text-hint -ml-1 shrink-0 cursor-grab touch-none select-none"
                class:cursor-grabbing={isDragging}
                role="button"
                tabindex="-1"
                aria-label="ドラッグして並び替え"
                data-testid="timer-drag-handle"
                title="ドラッグして並び替え"
                onpointerdown={(e) => onDragStart(timer.id, e)}
            >
                <Icon name="drag" />
            </span>
        {/if}
        {#if timer.name}
            <h3
                class="{nameAreaClass} {subsectionTitleClass}"
                data-testid="timer-name"
            >
                {timer.name}
            </h3>
        {/if}
        <div class="{actionAreaClass} ml-auto flex items-center gap-1">
            <IconButton
                onclick={() => onEdit(timer)}
                title="編集"
                aria-label="タイマー「{timerLabel}」を編集"
                data-testid="timer-edit-btn"
            >
                <Icon name="edit" />
            </IconButton>
            <IconButton
                onclick={() => onDelete(timer, showEphemeralDeleteEmphasis)}
                tone={showEphemeralDeleteEmphasis ? "dangerActive" : "danger"}
                title={showEphemeralDeleteEmphasis ? "削除 (確認なし)" : "削除"}
                aria-label="タイマー「{timerLabel}」を削除{showEphemeralDeleteEmphasis
                    ? '（確認なし）'
                    : ''}"
                data-testid="timer-delete-btn"
            >
                <Icon name="delete" />
            </IconButton>
        </div>
    </div>

    {#if timer.mode === "alarm" && timer.targetMinutes !== null}
        {#if editing}
            <div
                class="mb-4 flex items-center justify-center gap-1.5 text-base"
                data-testid="timer-target-display"
            >
                <Icon name="alarm" size="text" /><input
                    type="time"
                    bind:value={editValue}
                    {@attach focusEdit}
                    onblur={commitEdit}
                    onkeydown={handleEditKeydown}
                    class="-my-[7px] text-center {inputClass}"
                    data-testid="timer-time-input"
                />
            </div>
        {:else if !timer.running}
            <button
                bind:this={editButton}
                class="text-sub mb-4 flex w-full cursor-pointer items-center justify-center gap-1.5 bg-transparent text-base"
                onclick={startEditing}
                data-testid="timer-target-display"
            >
                <Icon name="alarm" size="text" />{formatTargetTime(
                    timer.targetMinutes,
                )}
            </button>
        {:else}
            <div
                class="text-hint mb-1 flex items-center justify-center gap-1.5 text-sm"
                data-testid="timer-target-display"
            >
                <Icon name="alarm" size="text" />{formatTargetTime(
                    timer.targetMinutes,
                )}
            </div>
        {/if}
    {/if}

    {#if !isStoppedAlarm}
        <div
            class="mb-4 text-center font-mono text-3xl font-bold sm:text-4xl"
            data-testid="timer-display"
        >
            {#if editing}
                <!-- eslint-disable-next-line glatasks/shared-ui -- 残り時間の大きな表示をその場で編集する欄なので、文字の大きさを表示に合わせる -->
                <input
                    type={timer.mode === "alarm" ? "time" : "text"}
                    bind:value={editValue}
                    {@attach focusEdit}
                    onblur={commitEdit}
                    onkeydown={handleEditKeydown}
                    class="rounded-control border-control bg-surface text-body focus:border-primary -my-[5px] w-full border px-2 py-1 text-center font-mono text-3xl font-bold focus:outline-none sm:text-4xl"
                    data-testid="timer-time-input"
                />
            {:else if timer.running}
                <span class="text-primary">
                    {formatTime(displaySeconds)}
                </span>
            {:else}
                <button
                    bind:this={editButton}
                    class="cursor-pointer bg-transparent {isExpired
                        ? 'text-danger'
                        : 'text-body'}"
                    onclick={startEditing}
                >
                    {formatTime(displaySeconds)}
                </button>
            {/if}
        </div>
    {/if}

    <div class="flex flex-wrap items-center justify-center gap-2">
        <div class="flex flex-nowrap items-center gap-2">
            {#if timer.running}
                {#if timer.mode !== "alarm"}
                    <Button
                        onclick={() => onPause(timer.id)}
                        variant="timerPause"
                        data-testid="timer-pause-btn"
                    >
                        <Icon name="pause" size="text" />一時停止
                    </Button>
                {/if}
            {:else}
                <Button
                    onclick={() => onStart(timer.id)}
                    disabled={displaySeconds <= 0}
                    variant="timerStart"
                    data-testid="timer-start-btn"
                >
                    <Icon name="start" size="text" />開始
                </Button>
            {/if}
            <Button
                onclick={() => onReset(timer.id)}
                variant="secondary"
                data-testid="timer-reset-btn"
            >
                <Icon name="reset" size="text" />リセット
            </Button>
        </div>
        <div class="flex flex-nowrap items-center gap-2">
            <Button
                onclick={() => onAdjust(timer.id, timer.adjustMinutes)}
                variant="timerAdjust"
                data-testid="timer-plus-btn"
            >
                +{timer.adjustMinutes}分
            </Button>
            <Button
                onclick={() => onAdjust(timer.id, -timer.adjustMinutes)}
                variant="timerAdjust"
                data-testid="timer-minus-btn"
            >
                -{timer.adjustMinutes}分
            </Button>
        </div>
    </div>
</div>
