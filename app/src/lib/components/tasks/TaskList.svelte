<script lang="ts">
    import { keepFocusVisible } from "#lib/actions/keep-focus-visible.ts";
    import { emptyTextClass } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import type { QueryKey } from "@tanstack/svelte-query";
    import Button from "#lib/components/ui/Button.svelte";
    import type { TaskStatus } from "#lib/schemas.ts";
    import { onDestroy, tick } from "svelte";
    import type { TaskListItem } from "#lib/types.ts";
    import { createDragReorder } from "#lib/actions/dnd-reorder.svelte.ts";
    import { isTempTaskId } from "#lib/client/tasks/task-cache.ts";
    import TaskItem from "./TaskItem.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";

    interface Props {
        tasks: TaskListItem[];
        isLoading: boolean;
        error?: string;
        queryErrorKey?: QueryKey;
        isFetching?: boolean;
        onRetry?: () => void;
        onToggle: (taskId: number, nextStatus: TaskStatus) => void;
        onEdit: (task: TaskListItem) => void;
        onReorder?: (taskIds: number[]) => void;
        onTaskDragOver?: (listId: number | null) => void;
        onTaskDrop?: (taskId: number, targetListId: number) => void;
        archivePageActions?: {
            previous: boolean;
            next: boolean;
            disabled: boolean;
            restore: (taskId: number) => void;
            move: (taskId: number, direction: "previous" | "next") => void;
        };
        updatedTaskIds?: Set<number>;
        unsentTaskIds?: ReadonlySet<number>;
    }

    let {
        tasks,
        isLoading,
        error,
        queryErrorKey = [],
        isFetching = false,
        onRetry = () => {},
        onToggle,
        onEdit,
        onReorder,
        onTaskDragOver,
        onTaskDrop,
        archivePageActions,
        updatedTaskIds,
        unsentTaskIds,
    }: Props = $props();

    let scrollElement: HTMLDivElement | undefined;

    export function scrollToTop(): void {
        if (scrollElement) scrollElement.scrollTop = 0;
    }

    $effect.pre(() => {
        if (!archivePageActions) return;
        const count = tasks.length;
        const list = scrollElement;
        const focused = document.activeElement;
        const row = focused?.closest('[role="listitem"]');
        if (!list || !row || !list.contains(row)) return;
        const index = [...list.querySelectorAll('[role="listitem"]')].indexOf(
            row,
        );
        void tick().then(() => {
            if (
                row.isConnected ||
                !list.isConnected ||
                document.activeElement !== document.body
            )
                return;
            const boxes = list.querySelectorAll<HTMLInputElement>(
                'input[type="checkbox"]',
            );
            (boxes[Math.min(index, count - 1)] ?? list).focus();
        });
    });

    const dnd = createDragReorder(
        () => tasks,
        (ids) => onReorder?.(ids),
        {
            externalDropTargetSelector: "[data-task-drop-list-id]",
            externalDropTargetIdAttribute: "taskDropListId",
            onExternalDropTargetChange: (listId) => onTaskDragOver?.(listId),
            onExternalDrop: (taskId, targetListId) =>
                onTaskDrop?.(taskId, targetListId),
        },
    );
    onDestroy(() => dnd.dispose());
</script>

<div
    bind:this={scrollElement}
    {@attach keepFocusVisible}
    data-retry-focus
    tabindex="-1"
    class="min-h-24 flex-1 overflow-y-auto sm:[scrollbar-gutter:stable]"
    data-testid="task-list-scroll"
>
    <div class="relative flex" class:p-4={isLoading}>
        <BusyIndicator busy={isLoading} label="読み込み中" />
    </div>
    {#if !isLoading && error}
        <QueryError
            message={error}
            queryKey={queryErrorKey}
            {isFetching}
            {onRetry}
            class="m-3 sm:m-4"
        />
    {:else if !isLoading && tasks.length === 0}
        <p class={emptyTextClass}>タスクはありません</p>
    {:else if !isLoading}
        <div
            class="border-line bg-surface sm:rounded-block border-y sm:mx-4 sm:mb-4 sm:border-x"
            role="list"
        >
            {#each tasks as task (task._key)}
                {#snippet item()}
                    <TaskItem
                        {task}
                        {onToggle}
                        {onEdit}
                        hasActionsBelow={!!archivePageActions}
                        isTempTask={isTempTaskId(task.id)}
                        isUnsent={unsentTaskIds?.has(task.id) ?? false}
                        isDragging={dnd.isActive && dnd.draggedId === task.id}
                        isRemoteUpdated={updatedTaskIds?.has(task.id) ?? false}
                        dropIndicator={dnd.isActive &&
                        dnd.dropTargetId === task.id
                            ? dnd.dropPosition
                            : null}
                        onDragStart={onReorder || onTaskDrop
                            ? dnd.handleDragStart
                            : undefined}
                    />
                {/snippet}
                {#if archivePageActions}
                    <div
                        class="border-line first:rounded-t-block border-b last:border-b-0"
                        role="listitem"
                    >
                        {@render item()}
                        <div
                            class="flex flex-wrap gap-2 px-3 pt-1 pb-4 sm:px-4"
                        >
                            <Button
                                variant="secondary"
                                aria-label={`完了済みのまま戻す: ${task.title || task.notes.slice(0, 40)}`}
                                busy={archivePageActions.disabled}
                                onclick={() =>
                                    archivePageActions?.restore(task.id)}
                            >
                                完了済みのまま戻す
                            </Button>
                            {#if archivePageActions.previous}
                                <Button
                                    variant="secondary"
                                    aria-label={`前のページの末尾へ移す: ${task.title}`}
                                    busy={archivePageActions.disabled}
                                    onclick={() =>
                                        archivePageActions?.move(
                                            task.id,
                                            "previous",
                                        )}
                                >
                                    前のページの末尾へ移す
                                </Button>
                            {/if}
                            {#if archivePageActions.next}
                                <Button
                                    variant="secondary"
                                    aria-label={`次のページの先頭へ移す: ${task.title}`}
                                    busy={archivePageActions.disabled}
                                    onclick={() =>
                                        archivePageActions?.move(
                                            task.id,
                                            "next",
                                        )}
                                >
                                    次のページの先頭へ移す
                                </Button>
                            {/if}
                        </div>
                    </div>
                {:else}
                    {@render item()}
                {/if}
            {/each}
        </div>
    {/if}
</div>
