<script lang="ts">
    import { createQuery, hashKey } from "@tanstack/svelte-query";
    import {
        currentRecordOptions,
        currentTaskOptions,
    } from "#lib/client/query-options.ts";
    import type { StoredOperation } from "#lib/client/outbox/operations.ts";
    import {
        describeRecord,
        describeTask,
    } from "#lib/client/outbox/overlay.ts";
    import { surfaceButtonClass } from "#lib/components/ui/styles.ts";

    interface Props {
        operation: StoredOperation;
        content: string;
        onRetry: () => void;
        onOverwrite: () => void;
        onDiscard: () => void;
    }

    let { operation, content, onRetry, onOverwrite, onDiscard }: Props =
        $props();

    const conflict = $derived(operation.failure?.conflict === true);
    const target = $derived("target" in operation ? operation.target : 0);
    const taskQuery = createQuery(() => ({
        ...currentTaskOptions(target),
        enabled: conflict && operation.kind === "task.update",
    }));
    const recordQuery = createQuery(() => ({
        ...currentRecordOptions(target),
        enabled: conflict && operation.kind === "record.update",
    }));
    const query = $derived(
        operation.kind === "task.update" ? taskQuery : recordQuery,
    );
    const current = $derived.by(() => {
        if (operation.kind === "task.update")
            return taskQuery.data && describeTask(taskQuery.data);
        return recordQuery.data && describeRecord(recordQuery.data);
    });

    const name = $derived(content.split("\n", 1)[0]);
    const contentClass =
        "rounded border border-gray-200 bg-gray-50 p-2 wrap-anywhere whitespace-pre-wrap dark:border-gray-600 dark:bg-gray-700";

    let copied = $state(false);
    async function copy() {
        await navigator.clipboard.writeText(content);
        copied = true;
        setTimeout(() => (copied = false), 2000);
    }
</script>

<li class="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-600">
    <div class="grid gap-2 sm:grid-cols-2">
        <div class="min-w-0">
            <p class="font-semibold">この端末の内容</p>
            <p class={contentClass} data-testid="unsent-failure-content">
                {content}
            </p>
        </div>
        {#if conflict}
            <div class="min-w-0">
                <p class="font-semibold">別の端末で変えた今の内容</p>
                <p
                    class={contentClass}
                    data-testid="unsent-failure-current"
                    data-query-error-key={query.isError
                        ? hashKey(
                              operation.kind === "task.update"
                                  ? currentTaskOptions(target).queryKey
                                  : currentRecordOptions(target).queryKey,
                          )
                        : undefined}
                >
                    {#if current}{current}{:else if query.isError}取得できませんでした。接続を確かめて、この画面を開き直してください。{:else if query.isSuccess}削除されています。残すには、この端末の内容をコピーして追加し直してください。{:else}読み込み中{/if}
                </p>
            </div>
        {/if}
    </div>
    {#if !conflict}<p>{operation.failure?.message}</p>{/if}
    <div class="flex flex-wrap gap-2">
        {#if conflict}
            <button
                type="button"
                class={surfaceButtonClass}
                aria-label="この内容で上書き: {name}"
                disabled={!current || query.isFetching}
                onclick={onOverwrite}
            >
                この内容で上書き
            </button>
        {:else}
            <button
                type="button"
                class={surfaceButtonClass}
                aria-label="送り直す: {name}"
                onclick={onRetry}
            >
                送り直す
            </button>
        {/if}
        <button
            type="button"
            class={surfaceButtonClass}
            aria-label="{copied ? 'コピーしました' : 'コピー'}: {name}"
            onclick={copy}
        >
            {copied ? "コピーしました" : "コピー"}
        </button>
        <button
            type="button"
            class={surfaceButtonClass}
            aria-label="破棄: {name}"
            onclick={onDiscard}
        >
            破棄
        </button>
    </div>
</li>
