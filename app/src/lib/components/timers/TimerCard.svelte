<script lang="ts">
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import {
        actionAreaClass,
        nameAreaClass,
    } from "#lib/components/ui/styles.ts";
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

    function cancelEdit() {
        editing = false;
    }

    function handleEditKeydown(e: KeyboardEvent) {
        if (e.key === "Enter") {
            e.preventDefault();
            commitEdit();
        } else if (e.key === "Escape") {
            e.preventDefault();
            cancelEdit();
        }
    }
</script>

<div
    class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800"
    class:opacity-50={isDragging}
    class:border-t-2={dropIndicator === "before"}
    class:border-t-blue-500={dropIndicator === "before"}
    class:border-b-2={dropIndicator === "after"}
    class:border-b-blue-500={dropIndicator === "after"}
    data-testid="timer-card"
    data-reorder-id={timer.id}
    role="listitem"
>
    <div class="mb-3 flex items-center justify-between gap-2">
        {#if onDragStart}
            <span
                class="shrink-0 cursor-grab touch-none text-gray-400 select-none dark:text-gray-500"
                class:cursor-grabbing={isDragging}
                role="button"
                tabindex="-1"
                aria-label="ドラッグして並び替え"
                data-testid="timer-drag-handle"
                title="ドラッグして並び替え"
                onpointerdown={(e) => onDragStart(timer.id, e)}
            >
                ⠿
            </span>
        {/if}
        {#if timer.name}
            <h3
                class="{nameAreaClass} font-medium text-gray-800 dark:text-gray-100"
                data-testid="timer-name"
            >
                {timer.name}
            </h3>
        {/if}
        <div class="{actionAreaClass} ml-auto flex items-center gap-1">
            <IconButton
                onclick={() => onEdit(timer)}
                title="編集"
                aria-label="タイマーを編集"
                data-testid="timer-edit-btn"
            >
                ✏️
            </IconButton>
            <IconButton
                onclick={() => onDelete(timer, showEphemeralDeleteEmphasis)}
                tone={showEphemeralDeleteEmphasis ? "dangerActive" : "danger"}
                title={showEphemeralDeleteEmphasis ? "削除 (確認なし)" : "削除"}
                aria-label="タイマーを削除"
                data-testid="timer-delete-btn"
            >
                🗑
            </IconButton>
        </div>
    </div>

    {#if timer.mode === "alarm" && timer.targetMinutes !== null}
        {#if editing}
            <div
                class="mb-1 text-center text-base"
                data-testid="timer-target-display"
            >
                🔔 <input
                    type="time"
                    bind:value={editValue}
                    onblur={commitEdit}
                    onkeydown={handleEditKeydown}
                    class="cursor-pointer rounded border border-gray-300 bg-white px-1 py-0.5 text-center text-base focus:border-blue-400 focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                    data-testid="timer-time-input"
                />
            </div>
        {:else if !timer.running}
            <button
                class="mb-1 w-full cursor-pointer bg-transparent text-center text-base text-gray-500 dark:text-gray-400"
                onclick={startEditing}
                data-testid="timer-target-display"
            >
                🔔 {formatTargetTime(timer.targetMinutes)}
            </button>
        {:else}
            <div
                class="mb-1 text-center text-sm text-gray-500 dark:text-gray-400"
                data-testid="timer-target-display"
            >
                🔔 {formatTargetTime(timer.targetMinutes)}
            </div>
        {/if}
    {/if}

    {#if !isStoppedAlarm}
        <div
            class="mb-4 text-center font-mono text-3xl font-bold sm:text-4xl"
            data-testid="timer-display"
        >
            {#if editing}
                <input
                    type={timer.mode === "alarm" ? "time" : "text"}
                    bind:value={editValue}
                    onblur={commitEdit}
                    onkeydown={handleEditKeydown}
                    class="w-full rounded border border-gray-300 bg-white px-2 py-1 text-center font-mono text-3xl font-bold text-gray-800 focus:border-blue-400 focus:outline-none sm:text-4xl dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                    data-testid="timer-time-input"
                />
            {:else if timer.running}
                <span class="text-blue-600">{formatTime(displaySeconds)}</span>
            {:else}
                <button
                    class="cursor-pointer bg-transparent {isExpired
                        ? 'text-red-500'
                        : 'text-gray-800 dark:text-gray-100'}"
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
                        ⏸ 一時停止
                    </Button>
                {/if}
            {:else}
                <Button
                    onclick={() => onStart(timer.id)}
                    disabled={displaySeconds <= 0}
                    variant="timerStart"
                    data-testid="timer-start-btn"
                >
                    ▶ 開始
                </Button>
            {/if}
            <Button
                onclick={() => onReset(timer.id)}
                variant="secondary"
                data-testid="timer-reset-btn"
            >
                🔄 リセット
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
