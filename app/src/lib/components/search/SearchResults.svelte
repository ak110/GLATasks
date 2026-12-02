<script lang="ts">
    import { taskTextColor } from "#lib/task-colors.ts";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import NotesExpandButton from "#lib/components/tasks/NotesExpandButton.svelte";
    import { grayButtonClass } from "#lib/components/ui/styles.ts";

    import { SvelteSet } from "svelte/reactivity";
    import type { SearchTaskResult } from "#lib/types.ts";
    import { clampDetector } from "#lib/actions/clamp.ts";
    import { linkify } from "#lib/client/search/linkify.ts";

    interface Props {
        query: string;
        searchResultsByList: Map<
            number,
            { title: string; tasks: SearchTaskResult[] }
        >;
        isLoading: boolean;
        error?: string;
        queryErrorKey?: string;
        onRetry?: () => void;
        onGoToResult: (listId: number, taskId?: number) => void;
    }

    let {
        query,
        searchResultsByList,
        isLoading,
        error,
        queryErrorKey,
        onRetry,
        onGoToResult,
    }: Props = $props();

    let clampedNotes = new SvelteSet<number>();
    let expandedNotes = new SvelteSet<number>();

    function toggleExpand(taskId: number) {
        if (expandedNotes.has(taskId)) expandedNotes.delete(taskId);
        else expandedNotes.add(taskId);
    }

    function makeClampCallback(taskId: number) {
        return (isClamped: boolean) => {
            if (isClamped) clampedNotes.add(taskId);
            else clampedNotes.delete(taskId);
        };
    }
</script>

<div
    class="border-b border-gray-200 bg-blue-50 px-4 py-3 dark:border-gray-700 dark:bg-blue-900/30"
>
    <h2 class="font-semibold text-gray-800 dark:text-gray-100">
        検索結果: "{query}"
    </h2>
</div>

<div class="relative flex" class:p-4={isLoading}>
    <BusyIndicator busy={isLoading} label="検索中" />
</div>
{#if !isLoading && error}
    <div
        role="alert"
        data-query-error-key={queryErrorKey}
        class="p-4 text-red-600 dark:text-red-400"
    >
        <p>{error}</p>
        <button type="button" onclick={onRetry} class={grayButtonClass}>
            再試行
        </button>
    </div>
{:else if !isLoading && searchResultsByList.size === 0}
    <p class="p-4 text-gray-400 dark:text-gray-500">
        該当するタスクがありません
    </p>
{:else if !isLoading}
    {#each [...searchResultsByList] as [listId, group] (listId)}
        <div
            class="border-b border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-700 dark:bg-gray-900"
        >
            <button
                class="cursor-pointer text-base font-medium text-blue-600 hover:underline dark:text-blue-400"
                onclick={() => onGoToResult(listId)}
            >
                {group.title}
            </button>
        </div>
        {#each group.tasks as task (task.id)}
            <div
                class="flex items-start gap-3 border-b border-gray-200 px-3 py-3 hover:bg-gray-50 sm:px-5 dark:border-gray-700 dark:hover:bg-gray-700"
                class:opacity-50={task.status === "archived"}
            >
                <div class="min-w-0 flex-1 wrap-break-word break-all">
                    {#if !task.title && task.notes}
                        <button
                            class="cursor-pointer text-left leading-tight {taskTextColor(
                                task.status,
                            )} hover:text-blue-600 dark:hover:text-blue-400"
                            class:line-through={task.status === "completed"}
                            class:line-clamp-5={!expandedNotes.has(task.id)}
                            onclick={() => onGoToResult(listId, task.id)}
                            use:clampDetector={makeClampCallback(task.id)}
                        >
                            <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                            {@html linkify(task.notes)}
                        </button>
                    {:else}
                        <button
                            class="cursor-pointer text-left leading-tight {taskTextColor(
                                task.status,
                            )} hover:text-blue-600 dark:hover:text-blue-400"
                            class:line-through={task.status === "completed"}
                            onclick={() => onGoToResult(listId, task.id)}
                        >
                            <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                            {@html linkify(task.title || "（空のタスク）")}
                        </button>
                        {#if task.notes}
                            <p
                                class="mt-0.5 whitespace-pre-wrap {taskTextColor(
                                    task.status,
                                    true,
                                )}"
                                class:line-clamp-5={!expandedNotes.has(task.id)}
                                use:clampDetector={makeClampCallback(task.id)}
                            >
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                                {@html linkify(task.notes)}
                            </p>
                        {/if}
                    {/if}
                </div>
                {#if clampedNotes.has(task.id) || expandedNotes.has(task.id)}
                    <NotesExpandButton
                        expanded={expandedNotes.has(task.id)}
                        onclick={() => toggleExpand(task.id)}
                    />
                {/if}
            </div>
        {/each}
    {/each}
{/if}
