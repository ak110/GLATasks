<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        choiceInputClass,
        choiceLabelClass,
        emptyTextClass,
        nameAreaClass,
        rowCardClass,
    } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import type { ScheduleInfo } from "#lib/types.ts";
    import { describeSchedule } from "#lib/schedule-utils.ts";

    interface Props {
        schedules: ScheduleInfo[];
        onEdit: (s: ScheduleInfo) => void;
        onToggle: (s: ScheduleInfo) => void;
        onDelete: (s: ScheduleInfo) => void;
    }

    let { schedules, onEdit, onToggle, onDelete }: Props = $props();
</script>

{#if schedules.length === 0}
    <p class={emptyTextClass}>定期TODOはありません</p>
{:else}
    <ul class="flex flex-col gap-1" data-testid="schedule-list">
        {#each schedules as schedule (schedule.id)}
            <li
                class="flex items-center justify-between gap-2 {rowCardClass}"
                data-testid="schedule-item"
                data-schedule-id={schedule.id}
            >
                <div class={nameAreaClass}>
                    <p
                        class="font-medium {schedule.enabled
                            ? 'text-body'
                            : 'text-hint'}"
                        data-testid="schedule-title"
                    >
                        {schedule.title}
                    </p>
                    <p class="text-hint text-sm" data-testid="schedule-summary">
                        {describeSchedule(schedule.rrule)}
                    </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                    <label class={choiceLabelClass}>
                        <input
                            class={choiceInputClass}
                            type="checkbox"
                            checked={schedule.enabled}
                            aria-label="「{schedule.title}」を有効にする"
                            onchange={(event) => {
                                event.currentTarget.checked = schedule.enabled;
                                onToggle(schedule);
                            }}
                            data-testid="schedule-enabled-toggle"
                        />
                        有効
                    </label>
                    <IconButton
                        onclick={() => onEdit(schedule)}
                        aria-label="「{schedule.title}」を編集"
                        title="編集"
                        data-testid="schedule-edit-btn"
                    >
                        <Icon name="edit" />
                    </IconButton>
                    <IconButton
                        onclick={() => onDelete(schedule)}
                        tone="danger"
                        aria-label="「{schedule.title}」を削除"
                        title="削除"
                        data-testid="schedule-delete-btn"
                    >
                        <Icon name="delete" />
                    </IconButton>
                </div>
            </li>
        {/each}
    </ul>
{/if}
