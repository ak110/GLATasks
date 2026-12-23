<script lang="ts">
    import {
        choiceInputClass,
        choiceLabelClass,
        errorTextClass,
        fieldLabelClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import CardPage from "#lib/components/layout/CardPage.svelte";
    import { isSubmitKey } from "#lib/client/ui/submit-key.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { onMount, untrack } from "svelte";
    import type { ActionData, PageData } from "./$types";

    import { createQuery, useQueryClient } from "@tanstack/svelte-query";
    import { activeTagCandidatesOptions } from "#lib/client/query-options.ts";
    import { subscribeQueryEvents } from "#lib/client/query-sync.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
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
    const failedInput = untrack(() =>
        form && "input" in form ? form.input : undefined,
    );
    let tags = $state<TagInfo[]>(failedInput?.tags ?? []);
    let input = $state("");
    const submittedTags = $derived.by(() => {
        const name = input.trim();
        if (!name || tags.some((tag) => tag.name === name)) return tags;
        return [...tags, { name, color: resolveTagColor(name, tags) }];
    });
    const validTags = $derived(TagsSchema.safeParse(submittedTags).success);
    const defaultText = failedInput?.text ?? untrack(() => data.initialText);
    const addedListTitle = $derived.by(() => {
        const added = form && "added" in form ? form.added : undefined;
        if (!added) return undefined;
        return data.lists.find((list) => list.id === added.listId)?.title ?? "";
    });
    let listId = $state<number | undefined>(failedInput?.listId || undefined);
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

{#if addedListTitle !== undefined}<CardPage title="タスクを追加しました">
        <p role="status" class="wrap-anywhere" data-testid="ingest-added">
            {addedListTitle
                ? `「${addedListTitle}」にタスクを追加しました。`
                : "タスクを追加しました。"}
        </p>
    </CardPage>{:else}<CardPage title="タスクを追加" error={form?.error}>
        <form method="POST">
            <div class="mb-3">
                <label class={fieldLabelClass} for="text"> 内容 </label>
                <textarea
                    id="text"
                    onkeydown={(event) => {
                        if (!isSubmitKey(event)) return;
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                    }}
                    name="text"
                    rows={3}
                    required
                    value={defaultText}
                    class="w-full {inputClass}"></textarea>
            </div>
            <div class="mb-3">
                <label class={fieldLabelClass} for="list_id"> リスト </label>
                <select
                    id="list_id"
                    name="list_id"
                    bind:value={listId}
                    required
                    class="w-full {inputClass}"
                >
                    {#each data.lists as list (list.id)}
                        <option value={list.id}>{list.title}</option>
                    {/each}
                </select>
            </div>
            <fieldset class="mb-3 min-w-0" disabled={!ready}>
                <legend class={fieldLabelClass}>タグ</legend>
                {#if candidates.isLoading}
                    <p role="status">タグ候補を読み込んでいます。</p>
                {:else if candidates.isError}
                    <QueryError
                        message="タグ候補を取得できませんでした。タグは手入力できます。"
                        queryKey={candidateOptions.queryKey}
                        isFetching={candidates.isFetching}
                        onRetry={() => candidates.refetch()}
                        class="mb-2"
                    />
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
                    <p role="alert" class="mt-1 {errorTextClass}">
                        タグは32個までです。不要なタグを外してください。
                    </p>
                {/if}
            </fieldset>
            <div class="flex items-center justify-between">
                <label class="{choiceLabelClass} py-2">
                    <input
                        class={choiceInputClass}
                        type="checkbox"
                        name="kind"
                        value="todo"
                        checked={failedInput?.isTodo ?? false}
                    />
                    TODO
                </label>
                <Button
                    type="submit"
                    disabled={!validTags}
                    variant="primary"
                    size="lg"
                >
                    タスクを追加
                </Button>
            </div>
        </form>
    </CardPage>{/if}
