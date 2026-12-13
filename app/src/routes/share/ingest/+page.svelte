<script lang="ts">
    import { onMount } from "svelte";
    import type { ActionData, PageData } from "./$types";

    import {
        createQuery,
        hashKey,
        useQueryClient,
    } from "@tanstack/svelte-query";
    import { activeTagCandidatesOptions } from "#lib/client/query-options.ts";
    import { subscribeQueryEvents } from "#lib/client/query-sync.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import { grayButtonClass } from "#lib/components/ui/styles.ts";
    import PageScrollArea from "#lib/components/layout/PageScrollArea.svelte";
    import TagEditor from "#lib/components/tasks/TagEditor.svelte";
    import { TagsSchema, type TagInfo } from "#lib/schemas.ts";
    import { resolveTagColor } from "#lib/tag-palette.ts";

    interface Props {
        data: PageData;
        form: ActionData;
    }

    let { data, form }: Props = $props();
    let ready = $state(false);
    onMount(() => {
        ready = true;
    });
    let tags = $state<TagInfo[]>([]);
    let input = $state("");
    const submittedTags = $derived.by(() => {
        const name = input.trim();
        if (!name || tags.some((tag) => tag.name === name)) return tags;
        return [...tags, { name, color: resolveTagColor(name, tags) }];
    });
    const validTags = $derived(TagsSchema.safeParse(submittedTags).success);
    const defaultText = $derived(data.initialText);
    const addedListTitle = $derived.by(() => {
        const added = form && "added" in form ? form.added : undefined;
        if (!added) return undefined;
        return data.lists.find((list) => list.id === added.listId)?.title ?? "";
    });
    let listId = $state<number>();
    const candidateOptions = $derived(
        activeTagCandidatesOptions(
            ready && addedListTitle === undefined ? (listId ?? null) : null,
        ),
    );
    const candidates = createQuery(() => candidateOptions);
    subscribeQueryEvents(useQueryClient(), [
        SSE_EVENTS.tasksUpdated,
        SSE_EVENTS.listsUpdated,
    ]);
</script>

<svelte:head>
    <title
        >{addedListTitle === undefined
            ? "タスクを追加"
            : "タスクを追加しました"} - GLATasks</title
    >
</svelte:head>

<PageScrollArea>
    <div
        class="flex flex-1 items-center justify-center bg-gray-100 p-3 dark:bg-gray-900"
    >
        <div
            class="w-full max-w-lg min-w-0 rounded-lg bg-white p-4 shadow dark:bg-gray-800 dark:text-gray-100"
        >
            {#if addedListTitle !== undefined}
                <div role="status" data-testid="ingest-added">
                    <h1
                        class="rounded bg-green-100 p-3 text-lg font-bold wrap-anywhere text-green-800"
                    >
                        {addedListTitle
                            ? `「${addedListTitle}」にタスクを追加しました。`
                            : "タスクを追加しました。"}
                    </h1>
                </div>
            {:else}
                <h1
                    class="mb-3 text-lg font-bold text-gray-800 dark:text-gray-100"
                >
                    タスクを追加
                </h1>
                {#if form?.error}
                    <p class="mb-3 rounded bg-red-100 p-3 text-red-700">
                        {form.error}
                    </p>
                {/if}
                <form method="POST">
                    <div class="mb-3">
                        <label
                            class="mb-1 block cursor-pointer font-medium text-gray-700 dark:text-gray-200"
                            for="text"
                        >
                            内容
                        </label>
                        <textarea
                            id="text"
                            name="text"
                            rows={3}
                            required
                            value={defaultText}
                            class="w-full rounded border border-gray-200 px-3 py-2 focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-700"
                        ></textarea>
                    </div>
                    <div class="mb-3">
                        <label
                            class="mb-1 block cursor-pointer font-medium text-gray-700 dark:text-gray-200"
                            for="list_id"
                        >
                            リスト
                        </label>
                        <select
                            id="list_id"
                            name="list_id"
                            bind:value={listId}
                            required
                            class="w-full rounded border border-gray-200 px-3 py-2 focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-700"
                        >
                            {#each data.lists as list (list.id)}
                                <option value={list.id}>{list.title}</option>
                            {/each}
                        </select>
                    </div>
                    <fieldset class="mb-3 min-w-0" disabled={!ready}>
                        <legend class="mb-1 font-medium">タグ</legend>
                        {#if candidates.isLoading}
                            <p role="status">タグ候補を読み込んでいます。</p>
                        {:else if candidates.isError}
                            <div
                                role="alert"
                                data-query-error-key={hashKey(
                                    candidateOptions.queryKey,
                                )}
                            >
                                <p>
                                    タグ候補を更新できませんでした。タグは手入力できます。
                                </p>
                                <button
                                    type="button"
                                    class={grayButtonClass}
                                    disabled={candidates.isFetching}
                                    onclick={() => void candidates.refetch()}
                                >
                                    再試行
                                </button>
                            </div>
                        {/if}
                        <TagEditor
                            bind:tags
                            bind:input
                            candidates={candidates.data ?? []}
                        />
                        <input
                            type="hidden"
                            name="tags"
                            value={JSON.stringify(submittedTags)}
                        />
                        {#if !validTags}
                            <p
                                role="alert"
                                class="mt-1 text-red-700 dark:text-red-300"
                            >
                                タグは32個までです。不要なタグを外してください。
                            </p>
                        {/if}
                    </fieldset>
                    <div class="flex items-center justify-between">
                        <label
                            class="flex cursor-pointer items-center gap-2 py-2"
                        >
                            <input
                                type="checkbox"
                                name="kind"
                                value="todo"
                                class="size-4 cursor-pointer"
                            />
                            TODO
                        </label>
                        <button
                            type="submit"
                            disabled={!validTags}
                            class="cursor-pointer rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            タスクを追加
                        </button>
                    </div>
                </form>
            {/if}
        </div>
    </div>
</PageScrollArea>
