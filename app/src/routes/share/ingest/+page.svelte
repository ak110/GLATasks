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
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { applyAction, deserialize } from "$app/forms";
    import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";
    import {
        checkConnectivity,
        CONNECTIVITY_RECOVERED_EVENT,
        UNREACHABLE_RECHECK_INTERVAL_MS,
    } from "#lib/client/sse/connection-recovery.svelte.ts";
    import { onMount, untrack } from "svelte";
    import type { ActionData, PageData } from "./$types";

    import { createQuery, useQueryClient } from "@tanstack/svelte-query";
    import { activeTagCandidatesOptions } from "#lib/client/query-options.ts";
    import { subscribeQueryEvents } from "#lib/client/query-sync.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import TagEditor from "#lib/components/tasks/TagEditor.svelte";
    import { TagsSchema, type TagInfo } from "#lib/schemas.ts";
    import { withTag } from "#lib/tag-palette.ts";

    interface Props {
        data: PageData;
        form: ActionData;
    }

    let { data, form }: Props = $props();
    let ready = $state(false);
    let pending = $state.raw<FormData>();
    let sending = $state(false);
    let message = $state("");
    let confirmedList = $state<number>();
    let disconnected = $state(false);
    const lifetime = new AbortController();
    $effect(() => {
        if (pending) return holdUnsavedDraft();
    });
    onMount(() => {
        ready = true;
        return () => lifetime.abort();
    });
    $effect(() => {
        if (!disconnected) return;
        const retry = () => void send();
        window.addEventListener("online", retry);
        window.addEventListener(CONNECTIVITY_RECOVERED_EVENT, retry);
        // pyfltr: allow-comment — 応答だけ失ったときは接続回復のイベントが来ない。
        const timer = setTimeout(() => {
            if (navigator.onLine) retry();
        }, UNREACHABLE_RECHECK_INTERVAL_MS);
        void checkConnectivity();
        return () => {
            clearTimeout(timer);
            window.removeEventListener("online", retry);
            window.removeEventListener(CONNECTIVITY_RECOVERED_EVENT, retry);
        };
    });

    function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
        event.preventDefault();
        if (!ready || !validTags || sending || confirmedList !== undefined)
            return;
        if (!pending) {
            message = "";
            const body = new FormData(event.currentTarget);
            body.set("request_id", crypto.randomUUID());
            body.set("user_id", String(data.recovery_user_id));
            pending = body;
        }
        void send();
    }

    async function send() {
        if (!pending || sending || lifetime.signal.aborted) return;
        disconnected = false;
        sending = true;
        const target = Number(pending.get("list_id"));
        let response: Response | undefined;
        let text: string | undefined;
        try {
            response = await fetch(location.href, {
                method: "POST",
                body: pending,
                redirect: "manual",
                headers: {
                    accept: "application/json",
                    "x-sveltekit-action": "true",
                },
                signal: AbortSignal.any([
                    lifetime.signal,
                    AbortSignal.timeout(60_000),
                ]),
            });
            text = await response.text();
        } catch (error) {
            if (!(error instanceof TypeError || error instanceof DOMException))
                throw error;
        }
        if (lifetime.signal.aborted) return;
        sending = false;
        if (!response || (response.ok && text === undefined)) {
            message =
                "追加を確認できませんでした。この画面を開いたままにすると、自動で再送します。";
            disconnected = true;
            return;
        }
        let result;
        try {
            if (text)
                result = deserialize<
                    NonNullable<ActionData>,
                    NonNullable<ActionData>
                >(text);
        } catch (error) {
            if (!(error instanceof SyntaxError || error instanceof TypeError))
                throw error;
        }
        if (
            (result?.type === "success" &&
                result.data?.added?.listId === target) ||
            (result?.type === "redirect" && result.location === "/#" + target)
        ) {
            // pyfltr: allow-comment — 追加の確定後に通信が切れ、一覧への移動だけが止まっても、同じ内容を新規に送らない。
            confirmedList = target;
            pending = undefined;
            await applyAction(result);
        } else if (
            result?.type === "redirect" ||
            response.type === "opaqueredirect" ||
            response.status === 401 ||
            response.status === 403
        ) {
            message =
                "別のタブで元のユーザーとしてログインし、再試行してください。";
        } else if (
            response.status === 413 ||
            (result?.type === "failure" && response.status < 500)
        ) {
            pending = undefined;
            message =
                result?.type === "failure"
                    ? (result.data?.error ?? "")
                    : response.status === 413
                      ? "送信できるサイズを超えています。内容を短くしてください。"
                      : "追加できませんでした。入力内容を確認してください。";
        } else {
            message =
                "追加を確認できませんでした。時間をおいて再試行してください。";
        }
    }
    const failedInput = untrack(() =>
        form && "input" in form ? form.input : undefined,
    );
    let tags = $state<TagInfo[]>(failedInput?.tags ?? []);
    let input = $state("");
    const submittedTags = $derived(withTag(tags, input));
    const validTags = $derived(TagsSchema.safeParse(submittedTags).success);
    let content = $state(failedInput?.text ?? untrack(() => data.initialText));
    let isTodo = $state(failedInput?.isTodo ?? false);
    const addedListTitle = $derived.by(() => {
        const addedId = confirmedList ?? form?.added?.listId;
        if (addedId === undefined) return undefined;
        return data.lists.find((list) => list.id === addedId)?.title ?? "";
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
            {addedListTitle ? `追加先：${addedListTitle}` : ""}
        </p>
    </CardPage>{:else}<CardPage
        title="タスクを追加"
        error={pending ? undefined : message || form?.error}
    >
        <form method="POST" onsubmit={submit}>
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
                    readonly={!!pending}
                    bind:value={content}
                    class="w-full {inputClass}"></textarea>
            </div>
            <div class="mb-3">
                <label class={fieldLabelClass} for="list_id"> リスト </label>
                <select
                    id="list_id"
                    name="list_id"
                    bind:value={listId}
                    disabled={!!pending}
                    required
                    class="w-full {inputClass}"
                >
                    {#each data.lists as list (list.id)}
                        <option value={list.id}>{list.title}</option>
                    {/each}
                </select>
            </div>
            <fieldset class="mb-3 min-w-0" disabled={!ready || !!pending}>
                <legend class={fieldLabelClass}>タグ</legend>
                {#if candidates.isLoading}
                    <p role="status">タグ候補を読み込んでいます。</p>
                {:else if candidates.isError && candidates.data === undefined}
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
            {#if pending && message}
                <p role="status" class="mb-3">{message}</p>
            {/if}
            <div class="flex items-center justify-between">
                <label class="{choiceLabelClass} py-2">
                    <input
                        class={choiceInputClass}
                        type="checkbox"
                        name="kind"
                        disabled={!!pending}
                        value="todo"
                        bind:checked={isTodo}
                    />
                    TODO
                </label>
                <BusyIndicator busy={sending} label="タスクを追加しています" />
                <Button
                    type="submit"
                    disabled={!ready || !validTags}
                    busy={sending}
                    variant="primary"
                    size="lg"
                >
                    {pending && message ? "再試行" : "タスクを追加"}
                </Button>
            </div>
        </form>
    </CardPage>{/if}
