<script lang="ts">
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

<ul class="flex flex-col gap-1" data-testid="schedule-list">
    {#each schedules as schedule (schedule.id)}
        <li
            class="flex items-center justify-between gap-2 rounded border border-gray-200 px-3 py-2 dark:border-gray-600"
            data-testid="schedule-item"
            class:opacity-50={!schedule.enabled}
        >
            <div class="min-w-0 flex-1">
                <p
                    class="truncate font-medium text-gray-800 dark:text-gray-100"
                    data-testid="schedule-title"
                >
                    {schedule.title}
                </p>
                <p
                    class="text-sm text-gray-500 dark:text-gray-400"
                    data-testid="schedule-summary"
                >
                    {describeSchedule(schedule.rrule)}
                </p>
            </div>
            <div class="flex shrink-0 items-center gap-1">
                <label class="flex cursor-pointer items-center gap-1 text-base">
                    <input
                        type="checkbox"
                        checked={schedule.enabled}
                        onchange={() => onToggle(schedule)}
                        data-testid="schedule-enabled-toggle"
                    />
                    有効
                </label>
                <IconButton
                    onclick={() => onEdit(schedule)}
                    aria-label="編集"
                    title="編集"
                    data-testid="schedule-edit-btn"
                >
                    ✏️
                </IconButton>
                <IconButton
                    onclick={() => onDelete(schedule)}
                    tone="danger"
                    aria-label="削除"
                    title="削除"
                    data-testid="schedule-delete-btn"
                >
                    🗑️
                </IconButton>
            </div>
        </li>
    {/each}
    {#if schedules.length === 0}
        <p class="text-gray-400 dark:text-gray-500">定期TODOはありません</p>
    {/if}
</ul>
