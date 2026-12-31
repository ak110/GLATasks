<script lang="ts">
    import {
        emptyTextClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import type { QueryKey } from "@tanstack/svelte-query";
    import { taskTextColor } from "#lib/task-colors.ts";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import NotesExpandButton from "#lib/components/tasks/NotesExpandButton.svelte";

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
        queryErrorKey?: QueryKey;
        isFetching?: boolean;
        onRetry?: () => void;
        onGoToResult: (listId: number, taskId?: number) => void;
    }

    let {
        query,
        searchResultsByList,
        isLoading,
        error,
        queryErrorKey = [],
        isFetching = false,
        onRetry = () => {},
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

    function resultColor(task: SearchTaskResult): string {
        return task.status === "active"
            ? "text-primary"
            : taskTextColor(task.status);
    }

    // pyfltr: allow-comment — 移動のボタンの上に文字を重ね、文字のうちリンクだけが押下を受ける。
    const resultTextClass =
        "pointer-events-none relative leading-tight peer-hover:underline [&_a]:pointer-events-auto";
</script>

{#snippet goToTask(listId: number, taskId: number, name: string)}
    <button
        type="button"
        class="peer absolute inset-0 cursor-pointer"
        aria-label={name}
        onclick={() => onGoToResult(listId, taskId)}
    ></button>
{/snippet}

<div class="border-line bg-surface border-b px-4 py-3">
    <h2 class={sectionTitleClass}>
        検索結果: "{query}"
    </h2>
</div>

<div class="relative flex" class:p-4={isLoading}>
    <BusyIndicator busy={isLoading} label="検索中" />
</div>
{#if !isLoading && error}
    <QueryError
        message={error}
        queryKey={queryErrorKey}
        {isFetching}
        {onRetry}
        class="m-3 sm:m-4"
    />
{:else if !isLoading && searchResultsByList.size === 0}
    <p class={emptyTextClass}>該当するタスクはありません</p>
{:else if !isLoading}
    {#each [...searchResultsByList] as [listId, group] (listId)}
        <div class="border-line bg-page border-b px-4 py-2">
            <button
                class="text-primary cursor-pointer text-base font-medium hover:underline"
                onclick={() => onGoToResult(listId)}
            >
                {group.title}
            </button>
        </div>
        {#each group.tasks as task (task.id)}
            <div
                class="border-line flex items-start gap-3 border-b px-3 py-3 sm:px-4"
            >
                <div class="min-w-0 flex-1 wrap-break-word break-all">
                    {#if !task.title && task.notes}
                        <div class="relative inline-block max-w-full">
                            {@render goToTask(listId, task.id, task.notes)}
                            <p
                                class="{resultTextClass} {resultColor(task)}"
                                class:line-through={task.status === "completed"}
                                class:line-clamp-5={!expandedNotes.has(task.id)}
                                use:clampDetector={makeClampCallback(task.id)}
                            >
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                                {@html linkify(task.notes)}
                            </p>
                        </div>
                    {:else}
                        {@const title = task.title || "（空のタスク）"}
                        <div class="relative inline-block max-w-full">
                            {@render goToTask(listId, task.id, title)}
                            <p
                                class="{resultTextClass} {resultColor(task)}"
                                class:line-through={task.status === "completed"}
                            >
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                                {@html linkify(title)}
                            </p>
                        </div>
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
                {#if task.notes && (clampedNotes.has(task.id) || expandedNotes.has(task.id))}
                    <NotesExpandButton
                        expanded={expandedNotes.has(task.id)}
                        onclick={() => toggleExpand(task.id)}
                    />
                {/if}
            </div>
        {/each}
    {/each}
{/if}
